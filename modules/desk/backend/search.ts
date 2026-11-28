// 查重: before a new idea is made, the ideas and the recent cards most like its words, grouped.
import { sql } from "@aihot/backend/db";
import { DUPLICATE_AT, likeness } from "./text.ts";

export interface SimilarResult {
  q: string;
  ideas: Array<{ id: number; title: string; summary: string; status: string; score: number }>;
  cards: Array<{ id: number; title: string; what: string | null; runDate: string; collectedIdeaId: number | null; score: number }>;
}

export async function similar(raw: string): Promise<SimilarResult> {
  const q = raw.replace(/\s+/g, " ").trim().slice(0, 300);
  if (q.length < 2) return { q, ideas: [], cards: [] };
  const ideas = await sql<{ id: number; title: string; summary: string; status: string }[]>`
    SELECT id::int AS id, title, summary, status FROM desk_ideas ORDER BY updated_at DESC LIMIT 2000`;
  const cards = await sql<{ id: number; title: string; what: string | null; run_date: string; collected: number | null; text: string }[]>`
    SELECT c.id::int AS id, coalesce(p.title, c.title) AS title, c.what, to_char(c.run_date, 'YYYY-MM-DD') AS run_date,
      (SELECT l.idea_id::int FROM desk_idea_cards l WHERE l.card_id = c.id AND l.relation <> 'related' LIMIT 1) AS collected,
      concat_ws(' ', c.title, p.title, c.what, p.summary) AS text
    FROM desk_cards c LEFT JOIN publications p ON p.article_id = c.article_id
    WHERE c.received_at > now() - interval '30 days'`;
  const hit = (text: string) => (text.includes(q) ? 1 : likeness(q, text));
  return {
    q,
    ideas: ideas.map((i) => ({ ...i, score: hit(`${i.title} ${i.summary}`) })).filter((i) => i.score >= DUPLICATE_AT)
      .sort((a, b) => b.score - a.score).slice(0, 5),
    cards: cards.map((c) => ({ id: c.id, title: c.title, what: c.what, runDate: c.run_date, collectedIdeaId: c.collected, score: hit(c.text) }))
      .filter((c) => c.score >= DUPLICATE_AT).sort((a, b) => b.score - a.score).slice(0, 5),
  };
}
