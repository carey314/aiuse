// 落地草稿: written by the model in the worker, never on a page request. Every request is a new version;
// a person's edit is a version too. A model result that arrives after a person saved a newer version is
// kept as a candidate and never replaces the person's text.
import { z } from "zod";
import { sql, type Db } from "@aihot/backend/db";
import { enqueueOn } from "@aihot/backend/jobs/queue";
import { defineQueue } from "@aihot/backend/modules";
import { modelRoute } from "@aihot/backend/editorial/models";
import { chatJson } from "@aihot/backend/providers/llm";
import { failureKind } from "@aihot/backend/providers/receipts";
import { DeskError } from "./common.ts";
import { listDepartments, selfPerson } from "./directory.ts";
import { DRAFT_SYSTEM, DRAFT_PROMPT_VERSION } from "./prompts.ts";

export const DraftSchema = z.object({
  scenarios: z.array(z.object({ department: z.string().max(40), step: z.string().max(120), how: z.string().max(300) })).min(1).max(5),
  dataToTry: z.string().max(400),
  firstStep: z.string().max(300),
  needs: z.string().max(300),
  risks: z.string().max(400),
});

export const draftQueue = defineQueue<{ draftId: number }>({
  name: "desk.draft",
  options: { policy: "standard", retryLimit: 0, expireInSeconds: 600 },
  worker: { batchSize: 1, pollingIntervalSeconds: 5 },
  run: async ([job]) => writeDraft(job!.draftId),
});

/** A new model version, queued in the caller's transaction. */
export async function queueDraft(ideaId: number, actor: string, db: Db): Promise<number> {
  const [row] = await db<{ id: number }[]>`
    INSERT INTO desk_idea_drafts (idea_id, version, author, status, actor)
    VALUES (${ideaId}, (SELECT coalesce(max(version), 0) + 1 FROM desk_idea_drafts WHERE idea_id = ${ideaId}), 'model', 'queued', ${actor})
    RETURNING id::int AS id`;
  await enqueueOn(draftQueue, { draftId: row!.id }, {}, db);
  return row!.id;
}

/** 重新生成. */
export async function regenerate(ideaId: number, actor: string): Promise<{ draftId: number }> {
  return sql.begin(async (tx) => {
    const [idea] = await tx`SELECT 1 FROM desk_ideas WHERE id = ${ideaId} FOR UPDATE`;
    if (!idea) throw new DeskError(404, "not_found", "没有这条想法");
    const [pending] = await tx<{ id: number }[]>`SELECT id::int AS id FROM desk_idea_drafts WHERE idea_id = ${ideaId} AND status = 'queued'`;
    if (pending) return { draftId: pending.id };
    const draftId = await queueDraft(ideaId, actor, tx);
    const me = await selfPerson(actor, tx);
    await tx`INSERT INTO desk_idea_events (idea_id, kind, data, actor, person_id) VALUES (${ideaId}, 'draft_requested', ${tx.json({ draftId })}, ${actor}, ${me?.id ?? null})`;
    return { draftId };
  });
}

/** A person's own version of the draft. */
export async function saveHumanDraft(ideaId: number, body: unknown, actor: string): Promise<{ draftId: number }> {
  const content = DraftSchema.parse((body as { content?: unknown } | null)?.content);
  return sql.begin(async (tx) => {
    const [idea] = await tx`SELECT 1 FROM desk_ideas WHERE id = ${ideaId} FOR UPDATE`;
    if (!idea) throw new DeskError(404, "not_found", "没有这条想法");
    const [row] = await tx<{ id: number }[]>`
      INSERT INTO desk_idea_drafts (idea_id, version, author, status, content, actor)
      VALUES (${ideaId}, (SELECT coalesce(max(version), 0) + 1 FROM desk_idea_drafts WHERE idea_id = ${ideaId}), 'human', 'ready', ${tx.json(content as never)}, ${actor})
      RETURNING id::int AS id`;
    const me = await selfPerson(actor, tx);
    await tx`INSERT INTO desk_idea_events (idea_id, kind, data, actor, person_id) VALUES (${ideaId}, 'draft_edited', ${tx.json({ draftId: row!.id })}, ${actor}, ${me?.id ?? null})`;
    await tx`UPDATE desk_ideas SET version = version + 1, updated_at = now() WHERE id = ${ideaId}`;
    return { draftId: row!.id };
  });
}

function userPrompt(idea: { title: string; summary: string; departments: string[] }, cards: Array<{ title: string; what: string | null; problem: string | null; borrow: string | null }>, departmentNames: string[]): string {
  const lines = [
    `想法：${idea.title}`,
    idea.summary && `一句话：${idea.summary}`,
    idea.departments.length ? `已选部门：${idea.departments.join("、")}` : "已选部门：还没选",
    `公司的部门：${departmentNames.join("、")}`,
  ];
  for (const [i, c] of cards.entries()) {
    lines.push(`\n来源卡片 ${i + 1}：${c.title}`);
    if (c.what) lines.push(`是什么：${c.what}`);
    if (c.problem) lines.push(`解决什么问题：${c.problem}`);
    if (c.borrow) lines.push(`可借的做法：${c.borrow}`);
  }
  return lines.filter(Boolean).join("\n");
}

export async function writeDraft(draftId: number): Promise<{ status: string }> {
  const [draft] = await sql<{ id: number; idea_id: number; version: number; status: string }[]>`
    SELECT id::int AS id, idea_id::int AS idea_id, version, status FROM desk_idea_drafts WHERE id = ${draftId}`;
  if (!draft || draft.status !== "queued") return { status: "skipped" };
  const [idea] = await sql<{ title: string; summary: string; departments: string[] }[]>`SELECT title, summary, departments FROM desk_ideas WHERE id = ${draft.idea_id}`;
  if (!idea) return { status: "skipped" };
  const departments = await listDepartments({ includeInactive: true });
  const names = new Map(departments.map((d) => [d.id, d.name]));
  const cards = await sql<{ title: string; what: string | null; problem: string | null; borrow: string | null }[]>`
    SELECT coalesce(p.title, c.title) AS title, c.what, c.problem, c.borrow
    FROM desk_idea_cards l JOIN desk_cards c ON c.id = l.card_id LEFT JOIN publications p ON p.article_id = c.article_id
    WHERE l.idea_id = ${draft.idea_id} AND l.relation <> 'related' ORDER BY l.added_at LIMIT 5`;
  try {
    const route = await modelRoute("deskDraft");
    const res = await chatJson({
      ...route,
      purpose: "desk_draft",
      subject: `desk-idea:${draft.idea_id}@draft${draft.version}`,
      promptVersion: DRAFT_PROMPT_VERSION,
      system: DRAFT_SYSTEM,
      user: userPrompt({ ...idea, departments: idea.departments.map((d) => names.get(d) ?? d) }, cards, departments.filter((d) => d.active).map((d) => d.name)),
      schema: DraftSchema,
      temperature: 0.4,
      maxTokens: 1200,
    });
    await sql.begin(async (tx) => {
      const [newer] = await tx`SELECT 1 FROM desk_idea_drafts WHERE idea_id = ${draft.idea_id} AND author = 'human' AND version > ${draft.version}`;
      await tx`
        UPDATE desk_idea_drafts SET status = ${newer ? "candidate" : "ready"}, content = ${tx.json(res.data as never)}, receipt_id = ${res.receiptId}, updated_at = now()
        WHERE id = ${draftId} AND status = 'queued'`;
    });
    return { status: "ready" };
  } catch (error) {
    const kind = failureKind(error);
    const message = kind === "off" ? "模型调用关着（MODEL_CALLS_ENABLED）或没配密钥" : kind === "budget" ? "预算用完了，熔断中" : String((error as Error).message).slice(0, 300);
    await sql`UPDATE desk_idea_drafts SET status = 'failed', error = ${message}, updated_at = now() WHERE id = ${draftId} AND status = 'queued'`;
    return { status: "failed" };
  }
}
