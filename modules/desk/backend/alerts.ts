// 没推来提醒: after each batch's due time the worker checks that batch. Three problems, each told once per
// batch: nothing was pushed, cards still unprocessed two hours after they arrived, or cards whose processing
// failed. Every finding is written to desk_alerts first; a DingTalk robot is told only with the switch on.
import { createHmac } from "node:crypto";
import { INTAKE_WINDOWS } from "@aihot/site";
import { sql } from "@aihot/backend/db";
import { credential } from "@aihot/backend/config";
import { sendWebhook } from "@aihot/backend/notify/feishu";
import { beijingDate, beijingInstant, SLOTS, type Slot } from "./common.ts";

const STUCK_MINUTES = 120;

export const alertsEnabled = () => /^(1|true|yes)$/i.test(process.env.DESK_ALERT_ENABLED ?? "");

interface Finding { key: string; kind: "missing" | "stuck" | "failed"; message: string }

export async function findProblems(now = new Date()): Promise<Finding[]> {
  const day = beijingDate(now);
  const out: Finding[] = [];
  for (const slot of SLOTS) {
    const w = INTAKE_WINDOWS[slot as Slot];
    if (now < beijingInstant(day, w.dueBy)) continue;
    const [run] = await sql<{ pushes: number }[]>`SELECT coalesce(sum(pushes), 0)::int AS pushes FROM desk_runs WHERE run_date = ${day} AND slot = ${slot}`;
    if (!run!.pushes) {
      out.push({ key: `missing:${day}:${slot}`, kind: "missing", message: `${day} ${w.label}（${w.at}）到 ${w.dueBy} 还没收到 Grok Bot 的推送。去 Grok 里看这次例程有没有跑、审批卡是不是过期了。` });
      continue;
    }
    const [counts] = await sql<{ stuck: number; failed: number }[]>`
      SELECT count(*) FILTER (WHERE a.processing_state = 'new' AND c.received_at < ${now} - make_interval(mins => ${STUCK_MINUTES}))::int AS stuck,
             count(*) FILTER (WHERE a.id IS NULL OR a.processing_state = 'failed')::int AS failed
      FROM desk_cards c LEFT JOIN articles a ON a.id = c.article_id
      WHERE c.run_date = ${day} AND c.slot = ${slot}`;
    if (counts!.stuck) out.push({ key: `stuck:${day}:${slot}`, kind: "stuck", message: `${day} ${w.label}有 ${counts!.stuck} 张卡收到超过 2 小时还没处理完。看后台运行记录，模型调用是不是关着或额度用完了。` });
    if (counts!.failed) out.push({ key: `failed:${day}:${slot}`, kind: "failed", message: `${day} ${w.label}有 ${counts!.failed} 张卡处理失败，在后台「内容」里能重排。` });
  }
  return out;
}

function signed(url: string, secret: string | null): string {
  if (!secret) return url;
  const timestamp = Date.now();
  const sign = encodeURIComponent(createHmac("sha256", secret).update(`${timestamp}\n${secret}`).digest("base64"));
  return `${url}${url.includes("?") ? "&" : "?"}timestamp=${timestamp}&sign=${sign}`;
}

/** Records new findings and tells the robot about each once. */
export async function checkIntake(now = new Date()): Promise<{ found: number; sent: number }> {
  const findings = await findProblems(now);
  let sent = 0;
  for (const f of findings) {
    const [inserted] = await sql<{ key: string }[]>`
      INSERT INTO desk_alerts (key, kind, message, delivery) VALUES (${f.key}, ${f.kind}, ${f.message}, ${alertsEnabled() ? "pending" : "off"})
      ON CONFLICT (key) DO NOTHING RETURNING key`;
    if (!inserted || !alertsEnabled()) continue;
    const webhook = credential("integrations", "DESK_ALERT_DINGTALK_WEBHOOK");
    if (!webhook) {
      await sql`UPDATE desk_alerts SET delivery = 'failed', error = 'DESK_ALERT_DINGTALK_WEBHOOK 没填', updated_at = now() WHERE key = ${f.key}`;
      continue;
    }
    try {
      const res = await sendWebhook(signed(webhook, credential("integrations", "DESK_ALERT_DINGTALK_SECRET")),
        { msgtype: "text", text: { content: `【AIUSE】${f.message}` } }, (json) => json?.errcode);
      await sql`UPDATE desk_alerts SET delivery = ${res.status === "sent" ? "sent" : "failed"}, error = ${res.status === "sent" ? null : res.body.slice(0, 300)}, updated_at = now() WHERE key = ${f.key}`;
      if (res.status === "sent") sent++;
    } catch (error) {
      await sql`UPDATE desk_alerts SET delivery = 'failed', error = ${String((error as Error).message).slice(0, 300)}, updated_at = now() WHERE key = ${f.key}`;
    }
  }
  return { found: findings.length, sent };
}

export async function recentAlerts(limit = 30) {
  return sql<{ key: string; kind: string; message: string; delivery: string; error: string | null; created_at: Date }[]>`
    SELECT key, kind, message, delivery, error, created_at FROM desk_alerts ORDER BY created_at DESC LIMIT ${limit}`;
}
