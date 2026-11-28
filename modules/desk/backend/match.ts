// 匹配: after the engine has judged a card's article, the worker (1) links the card to the ideas it is most
// like and (2) has the model review the departments the Bot guessed. Both run on a schedule, a few cards at
// a time. With model calls off the Bot's departments stay as they are, marked unreviewed.
import { z } from "zod";
import { sql } from "@aihot/backend/db";
import { modelCallsEnabled } from "@aihot/backend/config";
import { modelRoute } from "@aihot/backend/editorial/models";
import { chatJson } from "@aihot/backend/providers/llm";
import { failureKind, stopsBatchRun } from "@aihot/backend/providers/receipts";
import { listDepartments } from "./directory.ts";
import { linkRelatedIdeas } from "./ideas.ts";
import { DEPARTMENTS_PROMPT_VERSION, DEPARTMENTS_SYSTEM } from "./prompts.ts";

const MAX_REVIEW_ATTEMPTS = 3;

/** Cards whose article the engine has analyzed and that were never matched against the ideas. */
export async function matchNewCards(limit = 50): Promise<{ matched: number; links: number }> {
  const cards = await sql<{ id: number; text: string }[]>`
    SELECT c.id::int AS id, concat_ws(' ', c.title, p.title, c.what, c.problem, p.summary) AS text
    FROM desk_cards c JOIN articles a ON a.id = c.article_id LEFT JOIN publications p ON p.article_id = c.article_id
    WHERE c.matched_at IS NULL AND a.processing_state IN ('analyzed', 'skipped')
    ORDER BY c.received_at LIMIT ${limit}`;
  let links = 0;
  for (const card of cards) {
    await sql.begin(async (tx) => {
      const [collected] = await tx`SELECT 1 FROM desk_idea_cards WHERE card_id = ${card.id} AND relation <> 'related'`;
      if (!collected) links += await linkRelatedIdeas(card.id, card.text, tx);
      await tx`UPDATE desk_cards SET matched_at = now(), updated_at = now() WHERE id = ${card.id}`;
    });
  }
  return { matched: cards.length, links };
}

const ReviewSchema = z.object({ departments: z.array(z.object({ id: z.string().max(40), note: z.string().max(120) })).max(3) });

export async function reviewDepartments(limit = 10): Promise<{ reviewed: number; failed: number; stopped?: string }> {
  if (!modelCallsEnabled()) return { reviewed: 0, failed: 0, stopped: "model calls off" };
  const departments = await listDepartments();
  const active = new Map(departments.map((d) => [d.id, d.name]));
  const cards = await sql<{ id: number; title: string; what: string | null; problem: string | null; borrow: string | null; summary: string | null; claimed: string[]; attempts: number }[]>`
    SELECT c.id::int AS id, coalesce(p.title, c.title) AS title, c.what, c.problem, c.borrow, p.summary, c.claimed_departments AS claimed, c.review_attempts AS attempts
    FROM desk_cards c JOIN articles a ON a.id = c.article_id LEFT JOIN publications p ON p.article_id = c.article_id
    WHERE NOT c.departments_reviewed AND c.review_attempts < ${MAX_REVIEW_ATTEMPTS} AND a.processing_state = 'analyzed'
    ORDER BY c.received_at LIMIT ${limit}`;
  let reviewed = 0;
  let failed = 0;
  for (const card of cards) {
    const user = [
      `卡片：${card.title}`,
      card.what && `是什么：${card.what}`,
      card.problem && `解决什么问题：${card.problem}`,
      card.borrow && `可借的做法：${card.borrow}`,
      card.summary && `摘要：${card.summary}`,
      `Bot 初判：${card.claimed.join("、") || "无"}`,
      `部门表：${departments.map((d) => `${d.id}=${d.name}`).join("，")}`,
    ].filter(Boolean).join("\n");
    try {
      const res = await chatJson({
        ...(await modelRoute("deskDepartments")),
        purpose: "desk_departments",
        subject: `desk-card:${card.id}`,
        promptVersion: DEPARTMENTS_PROMPT_VERSION,
        system: DEPARTMENTS_SYSTEM,
        user,
        schema: ReviewSchema,
        temperature: 0,
        maxTokens: 400,
      });
      const kept = res.data.departments.filter((d, i, all) => active.has(d.id) && all.findIndex((x) => x.id === d.id) === i);
      await sql`
        UPDATE desk_cards SET departments = ${kept.map((d) => d.id)}, department_notes = ${sql.json(Object.fromEntries(kept.map((d) => [d.id, d.note])))},
          departments_reviewed = true, review_error = NULL, updated_at = now()
        WHERE id = ${card.id}`;
      reviewed++;
    } catch (error) {
      if (stopsBatchRun(error)) return { reviewed, failed, stopped: failureKind(error) };
      await sql`UPDATE desk_cards SET review_attempts = review_attempts + 1, review_error = ${String((error as Error).message).slice(0, 300)}, updated_at = now() WHERE id = ${card.id}`;
      failed++;
    }
  }
  return { reviewed, failed };
}
