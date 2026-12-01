// 今日 by topic (user, 2026-12-01: 按话题推): the cards the engine put in one event are one topic, however many
// bloggers posted it and on whichever day. A topic belongs to the batch of its newest card today; its earlier
// cards come along, so what was said yesterday and today's votes and claims add up.
//
// 今天必看 is three topics a batch (user, 2026-12-01), picked by a rule anyone can read on the card: a topic
// with no department or nothing to try is left out; the rest are ranked by fitting an idea under way, being
// one claim from the threshold, how many people are posting it, how many departments can use it, how hot the
// post is, how this blogger's cards have done, and the engine's score last; one topic per blogger and two per
// department. The owner can pin a topic in or drop it out.
import { sql } from "@aihot/backend/db";
import { addDays } from "@aihot/contracts/time";
import { CLAIMS_TO_START, reached, type ClaimView } from "./claims.ts";
import type { CardView } from "./cards.ts";
import type { Slot } from "./common.ts";

export const MUST_READ = 3;

export interface TopicView {
  key: string;
  slot: Slot;
  /** The card shown: the best judged one that came today. */
  lead: CardView;
  /** Every card of the topic: today's first, the lead first of all. */
  posts: CardView[];
  /** How many of its posts came today, and how many people posted it in all. */
  today: number;
  voices: number;
  departments: CardView["departments"];
  votes: number;
  voted: boolean;
  claims: ClaimView[];
  reached: boolean;
  collected: CardView["collected"];
  pick: "pin" | "drop" | null;
  must: { rank: number; reason: string } | null;
}

const handleOf = (author: string | null) => /^@(\S+)/.exec(author ?? "")?.[1]?.toLowerCase() ?? author?.trim().toLowerCase() ?? "";

export function buildTopics(day: CardView[], earlier: CardView[], record: Map<string, number>): Array<TopicView & { bonus: number }> {
  const groups = new Map<string, CardView[]>();
  for (const c of day) {
    const key = c.storyId !== null ? `story:${c.storyId}` : `card:${c.id}`;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  return [...groups.entries()].map(([key, mine]) => {
    const old = earlier.filter((c) => `story:${c.storyId}` === key);
    const judged = mine.filter((c) => c.state === "selected" || c.state === "not_selected");
    const lead = [...(judged.length ? judged : mine)].sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || b.receivedAt.localeCompare(a.receivedAt))[0]!;
    const posts = [lead, ...mine.filter((c) => c !== lead).sort((a, b) => b.receivedAt.localeCompare(a.receivedAt)), ...old.sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))];
    const newest = [...mine].sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))[0]!;
    const authors = new Set([...posts.map((c) => handleOf(c.author)), ...posts.flatMap((c) => c.also.map((a) => handleOf(a.author)))].filter(Boolean));
    const departments = [...new Map(posts.flatMap((c) => c.departments).map((d) => [d.id, d])).values()];
    const claims = posts.flatMap((c) => c.claims).sort((a, b) => a.at.localeCompare(b.at) || a.id - b.id);
    const picks = posts.map((c) => c.pick);
    return {
      key,
      slot: newest.slot,
      lead,
      posts,
      today: mine.length,
      voices: Math.max(authors.size, lead.voices),
      departments,
      votes: posts.reduce((n, c) => n + c.votes, 0),
      voted: posts.some((c) => c.voted),
      claims,
      reached: reached(claims, departments.map((d) => d.id)),
      collected: posts.find((c) => c.collected)?.collected ?? null,
      pick: picks.includes("drop") ? "drop" : picks.includes("pin") ? "pin" : null,
      must: null,
      bonus: record.get(handleOf(lead.author)) ?? 0,
    };
  });
}

const tenThousands = (n: number) => (n >= 10_000 ? `${Number((n / 10_000).toFixed(n >= 100_000 ? 0 : 1))} 万` : String(n));

/** Score one topic and say why, for 今天必看. */
export function scoreTopic(tp: TopicView & { bonus: number }): { points: number; reason: string; eligible: boolean } {
  const lead = tp.lead;
  const parts: Array<[number, string]> = [];
  const under = lead.related.find((r) => r.status === "doing" || r.status === "evaluating");
  if (under) parts.push([40, `接上「${under.title}」`]);
  if (!tp.reached && tp.claims.length === CLAIMS_TO_START - 1) parts.push([30, "差 1 人就开工"]);
  else if (tp.claims.length) parts.push([8 * tp.claims.length, `已有 ${tp.claims.length} 人认领`]);
  if (tp.voices > 1) parts.push([Math.min(36, 12 * (tp.voices - 1)), `${tp.voices} 位博主在聊`]);
  if (tp.departments.length > 1) parts.push([6 * Math.min(3, tp.departments.length), `${tp.departments.slice(0, 3).map((d) => d.name).join("、")}都用得上`]);
  const likes = Math.max(0, ...tp.posts.map((c) => c.likes ?? 0));
  if (likes >= 1000) parts.push([likes >= 10_000 ? 15 : 8, `${tenThousands(likes)}人点赞`]);
  if (tp.votes) parts.push([3 * tp.votes, `${tp.votes} 人觉得有用`]);
  if (tp.bonus >= 5) parts.push([tp.bonus, "这位博主的卡常被认领"]);
  else if (tp.bonus < 0) parts.push([tp.bonus, ""]);
  const engine = (lead.score ?? 0) / 10;
  const points = parts.reduce((n, [p]) => n + p, 0) + engine;
  const best = parts.filter(([p, r]) => p > 0 && r).sort((a, b) => b[0] - a[0])[0];
  const hasTry = !!(lead.digest?.steps.length || lead.borrow);
  return { points, reason: best?.[1] ?? `推荐度 ${Math.round(lead.score ?? 0)}`, eligible: tp.departments.length > 0 && hasTry };
}

/** The batch's topics with 今天必看 marked and first, the rest by score after them. */
export function pickMustReads(topics: Array<TopicView & { bonus: number }>): TopicView[] {
  const scored = topics.map((tp) => ({ tp, ...scoreTopic(tp) })).sort((a, b) => b.points - a.points);
  const chosen: typeof scored = [];
  const blogger = new Set<string>();
  const perDept = new Map<string, number>();
  const take = (x: (typeof scored)[number]) => {
    chosen.push(x);
    blogger.add(handleOf(x.tp.lead.author));
    const d = x.tp.departments[0]?.id;
    if (d) perDept.set(d, (perDept.get(d) ?? 0) + 1);
  };
  for (const x of scored) if (x.tp.pick === "pin") take(x);
  for (const x of scored) {
    if (chosen.length >= MUST_READ) break;
    if (chosen.includes(x) || x.tp.pick === "drop" || !x.eligible) continue;
    if (blogger.has(handleOf(x.tp.lead.author)) || (perDept.get(x.tp.departments[0]?.id ?? "") ?? 0) >= 2) continue;
    take(x);
  }
  // Too few kinds to spread: fill from what the spread rule passed over.
  for (const x of scored) {
    if (chosen.length >= MUST_READ) break;
    if (!chosen.includes(x) && x.tp.pick !== "drop" && x.eligible) take(x);
  }
  const strip = ({ bonus: _bonus, ...tp }: TopicView & { bonus: number }): TopicView => tp;
  return [
    ...chosen.map((x, i) => ({ ...strip(x.tp), must: { rank: i + 1, reason: x.tp.pick === "pin" ? "你置顶的" : x.reason } })),
    ...scored.filter((x) => !chosen.includes(x)).map((x) => strip(x.tp)),
  ];
}

/**
 * How a blogger's cards have done over the 30 days before `day`: votes and claims (twice) less the times
 * someone set one aside, per card, from −10 to 10; a blogger with fewer than three cards has no record yet.
 */
export async function authorRecord(day: string): Promise<Map<string, number>> {
  const rows = await sql<{ author: string; cards: number; votes: number; claims: number; dismissals: number }[]>`
    SELECT c.author, count(*)::int AS cards,
           coalesce(sum((SELECT count(*) FROM desk_card_votes v WHERE v.card_id = c.id)), 0)::int AS votes,
           coalesce(sum((SELECT count(*) FROM desk_card_claims k WHERE k.card_id = c.id)), 0)::int AS claims,
           coalesce(sum((SELECT count(*) FROM desk_card_dismissals d WHERE d.card_id = c.id)), 0)::int AS dismissals
    FROM desk_cards c WHERE c.author IS NOT NULL AND c.run_date >= ${addDays(day, -30)} AND c.run_date < ${day}
    GROUP BY c.author HAVING count(*) >= 3`;
  return new Map(rows.map((r) => [handleOf(r.author), Math.max(-10, Math.min(10, Math.round(((r.votes + 2 * r.claims - r.dismissals) / r.cards) * 5)))]));
}
