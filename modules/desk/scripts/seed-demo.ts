// Demo data for looking at the desk on a local machine: three people, two ideas, and today's two batches as
// if the engine had already judged them. It writes publications directly, which only the engine's
// publication code may do in a real deployment, so it refuses any database but the local `aiuse`.
//   node --env-file=.env modules/desk/scripts/seed-demo.ts
import { sql, closeDb } from "@aihot/backend/db";
import { stopBoss } from "@aihot/backend/jobs/queue";
import { installModules } from "@aihot/backend/modules";
import desk from "../server.ts";
import { pushCards } from "../backend/intake.ts";
import { ensureDepartments } from "../backend/directory.ts";
import { matchNewCards } from "../backend/match.ts";
import { beijingDate } from "../backend/common.ts";

const url = new URL(process.env.DATABASE_URL ?? "");
if (!["127.0.0.1", "localhost"].includes(url.hostname) || url.pathname !== "/aiuse") {
  throw new Error(`Demo data only goes into the local aiuse database (got ${url.host}${url.pathname})`);
}
installModules([desk]);

const actor = `dev:${process.env.DEV_AUTH_DISPLAY_NAME || "Dev Admin"}`;
const day = beijingDate(new Date());
const tag = day.replaceAll("-", "");
// Post ids carry the day, so a demo seeded on another day brings new cards instead of repeats of old ones.
const postId = (n: string) => `186${tag}${n}`;

async function person(name: string, departmentId: string, contact: string, me = false) {
  const [found] = await sql<{ id: number }[]>`SELECT id::int AS id FROM desk_people WHERE name = ${name}`;
  if (found) return found.id;
  const [row] = await sql<{ id: number }[]>`
    INSERT INTO desk_people (name, department_id, contact, account) VALUES (${name}, ${departmentId}, ${contact}, ${me ? actor : null}) RETURNING id::int AS id`;
  return row!.id;
}

async function idea(title: string, summary: string, status: string, departments: string[], proposer: number, collaborators: number[], next: string | null) {
  const [found] = await sql<{ id: number }[]>`SELECT id::int AS id FROM desk_ideas WHERE title = ${title}`;
  if (found) return found.id;
  const [row] = await sql<{ id: number }[]>`
    INSERT INTO desk_ideas (title, summary, status, origin, proposer_id, departments, next_step, next_owner_id, created_by)
    VALUES (${title}, ${summary}, ${status}, 'manual', ${proposer}, ${departments}, ${next}, ${proposer}, ${actor}) RETURNING id::int AS id`;
  for (const p of collaborators) await sql`INSERT INTO desk_idea_collaborators (idea_id, person_id) VALUES (${row!.id}, ${p}) ON CONFLICT DO NOTHING`;
  await sql`INSERT INTO desk_idea_events (idea_id, kind, data, actor, person_id) VALUES (${row!.id}, 'created', ${sql.json({ origin: "manual" })}, ${actor}, ${proposer})`;
  return row!.id;
}

const CARDS = {
  am: [
    { id: "0101", title: "答卷工坊：用帮助文档自动起草客服答复", author: "@note_lab", score: 92, category: "ai-products", departments: ["service", "presales"],
      what: "从公开帮助文档生成客服答复草稿，每句都带出处", problem: "新人反复查手册，口径不一致", borrow: "先按意图分流，再给带出处的答复",
      reason: "客服部正在试「售后首问分流」，这个做法可以直接接上" },
    { id: "0102", title: "巡检笔记", author: "@field_notes", score: 81, category: "tip", departments: ["rnd", "ops"],
      what: "用 AI 整理巡检录音，自动提取问题与待办", problem: "巡检记录散在语音和照片里，复查找不到", borrow: "先拿一条线路的录音试，异常映射到工单字段",
      reason: "运维每天都有巡检记录，先拿一条线路试成本很低" },
    { id: "0103", title: "表核镜", author: "@table_mirror", score: 78, category: "ai-products", departments: ["finance"],
      what: "自动检查两张表的缺列、重复和口径不一致", problem: "月末人工逐行核对容易漏", borrow: "用一份脱敏的月末台账对照人工结果",
      reason: "和财务的「月末对账清单试点」是同一件事" },
    { id: "0104", title: "售前问答地图", author: "@work_map", score: 74, category: "tip", departments: ["presales"],
      what: "把常见售前问题整理成可检索的问答卡片", problem: "新人临场找资料，难判断哪个版本有效", borrow: "先整理十个最常问的问题，挂上对应材料",
      reason: "售前新人上手慢，先做十问成本低" },
  ],
  pm: [
    { id: "0201", title: "工单分级助手", author: "@ticket_prior", score: 76, category: "ai-products", departments: ["service"],
      what: "根据工单描述自动判断优先级和类别", problem: "人工分级耗时，高峰期容易分错", borrow: "拿最近一周工单做规则测试，先只给建议不自动派",
      reason: "可以和首问分流一起试" },
    { id: "0202", title: "会议纪要拆分", author: "@meeting_split", score: 63, category: "tip", departments: ["rnd", "service"],
      what: "把会议纪要自动拆成任务、负责人和截止时间", problem: "会后任务不清楚，容易遗漏", borrow: "先拿三次周会纪要试拆分格式",
      reason: null },
    { id: "0203", title: "合同条款比对", author: "@contract_diff", score: 58, category: "tip", departments: [],
      what: "对比两版合同的条款差异并标出风险点", problem: "人工逐条比对慢，改动容易漏看", borrow: "选两份已签合同试，结果给法务人工复核",
      reason: null },
  ],
};

async function main() {
  await ensureDepartments();
  const li = await person("李敏", "service", "分机 8021", true);
  const wang = await person("王工", "presales", "分机 8033");
  const chen = await person("陈晨", "rnd", "分机 8106");
  await idea("售后首问分流试验", "用帮助文档自动起草客服首问答复，先在售后组小范围试", "doing", ["service", "presales"], li, [li, wang], "周三前抽 20 条脱敏历史问询，核对四类分流口径");
  await idea("月末对账清单试点", "月末对账先用表格比对出差异清单，再人工确认", "done", ["finance"], wang, [wang], null);
  await idea("巡检记录结构化", "把巡检记录按统一字段整理，便于查询和统计", "evaluating", ["rnd", "ops"], chen, [chen], "抽 10 条历史巡检记录试字段");

  for (const slot of ["am", "pm"] as const) {
    const cards = CARDS[slot];
    await pushCards({
      runId: `demo-${tag}-${slot}`, window: slot,
      cards: cards.map((c) => ({ url: `https://x.com/${c.author.slice(1)}/status/${postId(c.id)}`, title: c.title, author: c.author, what: c.what, problem: c.problem, borrow: c.borrow, departments: c.departments })),
    });
    for (const c of cards) {
      const [card] = await sql<{ article_id: string; received_at: Date }[]>`SELECT article_id, received_at FROM desk_cards WHERE post_key = ${`x:${postId(c.id)}`}`;
      if (!card) continue;
      await sql`UPDATE articles SET processing_state = 'analyzed' WHERE id = ${card.article_id}`;
      await sql`
        INSERT INTO publications (article_id, title, summary, reason, category, score, source_id, channel, url, discovered_at, timeline_at, sort_at, eligible, selected, visibility, visible_after, selected_ready_at)
        VALUES (${card.article_id}, ${c.title}, ${c.what}, ${c.reason}, ${c.category}, ${c.score}, 'grok-bot', 'x', ${`https://x.com/${c.author.slice(1)}/status/${postId(c.id)}`},
          ${card.received_at}, ${card.received_at}, ${card.received_at}, true, true, 'public', now() - interval '1 minute', now() - interval '1 minute')
        ON CONFLICT (article_id) DO UPDATE SET selected = true, score = excluded.score, reason = excluded.reason, summary = excluded.summary, visible_after = excluded.visible_after`;
    }
  }
  // The Bot guessed the departments; the review would confirm them. Mark them reviewed for the demo.
  await sql`UPDATE desk_cards SET departments_reviewed = true WHERE run_id LIKE ${`demo-${tag}-%`}`;
  // Matching again from scratch keeps the demo the same however often it is reseeded.
  await sql`UPDATE desk_cards SET matched_at = NULL WHERE run_id LIKE ${`demo-${tag}-%`}`;
  const matched = await matchNewCards();
  // The finance card is already the source of the finished pilot.
  const [fin] = await sql<{ id: number }[]>`SELECT id::int AS id FROM desk_cards WHERE post_key = ${`x:${postId("0103")}`}`;
  const [pilot] = await sql<{ id: number }[]>`SELECT id::int AS id FROM desk_ideas WHERE title = '月末对账清单试点'`;
  if (fin && pilot) {
    await sql`DELETE FROM desk_idea_cards WHERE card_id = ${fin.id} AND relation = 'related'`;
    await sql`INSERT INTO desk_idea_cards (idea_id, card_id, relation, added_by) VALUES (${pilot.id}, ${fin.id}, 'source', ${actor}) ON CONFLICT DO NOTHING`;
  }
  console.log(JSON.stringify({ day, matched }));
}

await main();
await stopBoss();
await closeDb();
