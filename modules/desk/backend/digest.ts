// 提炼: the desk shows every card as one line, a few facts, before and after, and steps to try (PRD 8.2,
// B+C picked 2026-12-01). The Bot writes those since its 15:04 rules; a card that came without them (sent
// earlier, or cut by an older site version) gets them written here from the Bot's own three parts and the
// post, a few cards at a time, newest first. With model calls off the card shows the Bot's three parts.
import { sql } from "@aihot/backend/db";
import { modelCallsEnabled } from "@aihot/backend/config";
import { modelRoute } from "@aihot/backend/editorial/models";
import { chatJson } from "@aihot/backend/providers/llm";
import { failureKind, stopsBatchRun } from "@aihot/backend/providers/receipts";
import { DigestFields, digestOf } from "./intake.ts";
import { DIGEST_PROMPT_VERSION, DIGEST_SYSTEM } from "./prompts.ts";

const MAX_ATTEMPTS = 3;

export async function writeDigests(limit = 10): Promise<{ written: number; failed: number; stopped?: string }> {
  if (!modelCallsEnabled()) return { written: 0, failed: 0, stopped: "model calls off" };
  const cards = await sql<{ id: number; title: string; post: string | null; what: string | null; problem: string | null; borrow: string | null }[]>`
    SELECT c.id::int AS id, coalesce(p.title, c.title) AS title, c.post_text AS post, c.what, c.problem, c.borrow
    FROM desk_cards c LEFT JOIN publications p ON p.article_id = c.article_id
    WHERE c.digest IS NULL AND c.digest_attempts < ${MAX_ATTEMPTS} AND coalesce(c.what, c.problem, c.borrow, c.post_text) IS NOT NULL
    ORDER BY c.received_at DESC, c.id DESC LIMIT ${limit}`;
  let written = 0;
  let failed = 0;
  for (const card of cards) {
    const user = [
      `卡片：${card.title}`,
      card.post && `原帖：${card.post.slice(0, 2000)}`,
      card.what && `是什么：${card.what}`,
      card.problem && `解决什么：${card.problem}`,
      card.borrow && `怎么借：${card.borrow}`,
    ].filter(Boolean).join("\n");
    try {
      const res = await chatJson({
        ...(await modelRoute("deskDigest")),
        purpose: "desk_digest",
        subject: `desk-card:${card.id}`,
        promptVersion: DIGEST_PROMPT_VERSION,
        system: DIGEST_SYSTEM,
        user,
        schema: DigestFields,
        temperature: 0.2,
        maxTokens: 600,
      });
      const digest = digestOf(res.data);
      // A take that came back empty is not asked for again; the card keeps the Bot's three parts.
      await sql`
        UPDATE desk_cards SET digest = ${digest ? sql.json(digest as never) : null}, digest_attempts = ${digest ? 0 : MAX_ATTEMPTS}, updated_at = now()
        WHERE id = ${card.id} AND digest IS NULL`;
      if (digest) written++;
    } catch (error) {
      if (stopsBatchRun(error)) return { written, failed, stopped: failureKind(error) };
      await sql`UPDATE desk_cards SET digest_attempts = digest_attempts + 1, updated_at = now() WHERE id = ${card.id}`;
      failed++;
    }
  }
  return { written, failed };
}
