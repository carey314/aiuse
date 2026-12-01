// Cards as the desk shows them. A card's state is read from the engine, never copied: what the engine
// selected (publication/scope.ts) is on 今日, the department pages and the related lists; withdrawing
// an article takes it off all of them at once. Dismissing is the signed-in person's own choice.
import { sql, type Db } from "@aihot/backend/db";
import { selectedCondition } from "@aihot/backend/publication/scope";
import { beijingDate, DeskError, isDay, SLOTS, type Slot } from "./common.ts";
import { listDepartments } from "./directory.ts";
import { z } from "zod";
import { claimsOf, reached, siblings, type ClaimView } from "./claims.ts";
import { authorRecord, buildTopics, pickMustReads, type TopicView } from "./topics.ts";

type Fragment = ReturnType<typeof sql>;

export type CardState = "processing" | "selected" | "not_selected" | "failed";

export interface CardView {
  id: number;
  slot: Slot;
  runDate: string;
  url: string;
  quotedUrl: string | null;
  author: string | null;
  publishedAt: string | null;
  receivedAt: string;
  /** The engine's Chinese title once written, else the Bot's. */
  title: string;
  summary: string | null;
  what: string | null;
  problem: string | null;
  borrow: string | null;
  category: string | null;
  score: number | null;
  storyId: number | null;
  state: CardState;
  departments: Array<{ id: string; name: string; note: string | null }>;
  departmentsReviewed: boolean;
  dismissed: boolean;
  collected: { ideaId: number; title: string; relation: "origin" | "source" } | null;
  related: Array<{ ideaId: number; title: string; status: string; score: number; collaborators: Array<{ id: number; name: string }> }>;
  /** The engine's reason for selecting it, once written. */
  reason: string | null;
  /** Distinct authors reporting the same event (the card's own included). */
  voices: number;
  /** The post as the Bot copied it, untranslated. */
  postText: string | null;
  votes: number;
  voted: boolean;
  claims: ClaimView[];
  /** The claims reach the go threshold (claims.ts). */
  reached: boolean;
  /** Grok's short take, when the Bot wrote one (intake.ts). */
  digest: Digest | null;
  likes: number | null;
  views: number | null;
  /** Other people's posts on the same thing the Bot saw in the same run. */
  also: Array<{ url: string; author: string | null; postText: string | null }>;
  pick: "pin" | "drop" | null;
}

export interface Digest { gist: string | null; facts: string[]; before: string | null; after: string | null; steps: string[]; caution: string | null }

interface Row {
  id: number;
  slot: Slot;
  run_date: string;
  url: string;
  quoted_url: string | null;
  author: string | null;
  published_at: Date | null;
  received_at: Date;
  title: string;
  pub_title: string | null;
  summary: string | null;
  reason: string | null;
  voices: number;
  what: string | null;
  problem: string | null;
  borrow: string | null;
  category: string | null;
  score: string | null;
  story_id: number | null;
  state: CardState;
  departments: string[];
  department_notes: Record<string, string>;
  departments_reviewed: boolean;
  dismissed: boolean;
  post_text: string | null;
  digest: Digest | null;
  likes: number | null;
  views: string | null;
  also: CardView["also"];
  pick: "pin" | "drop" | null;
  votes: number;
  voted: boolean;
}

/** The derived state, from the article's processing and its publication as the site shows it now. */
export function stateSql(now: Date) {
  return sql`CASE
    WHEN a.id IS NULL OR a.processing_state = 'failed' THEN 'failed'
    WHEN a.processing_state = 'new' THEN 'processing'
    WHEN p.article_id IS NOT NULL AND ${selectedCondition(now)} THEN 'selected'
    ELSE 'not_selected' END`;
}

async function readCards(where: Fragment, actor: string, now: Date, db: Db = sql): Promise<CardView[]> {
  const rows = await db<Row[]>`
    SELECT c.id::int AS id, c.slot, to_char(c.run_date, 'YYYY-MM-DD') AS run_date, c.url, c.quoted_url, c.author, c.published_at, c.received_at,
           c.title, p.title AS pub_title, p.summary, p.reason, c.what,
           CASE WHEN p.story_id IS NULL THEN 1 ELSE (SELECT greatest(count(DISTINCT coalesce(a2.author, a2.source_id)), 1)::int FROM publications p2 JOIN articles a2 ON a2.id = p2.article_id WHERE p2.story_id = p.story_id) END AS voices, c.problem, c.borrow, p.category, p.score::text AS score, p.story_id::int AS story_id,
           ${stateSql(now)} AS state, c.departments, c.department_notes, c.departments_reviewed,
           EXISTS (SELECT 1 FROM desk_card_dismissals d WHERE d.card_id = c.id AND d.actor = ${actor}) AS dismissed,
           c.post_text, c.digest, c.likes, c.views::text AS views, c.also, c.pick, (SELECT count(*)::int FROM desk_card_votes v WHERE v.card_id = c.id) AS votes,
           EXISTS (SELECT 1 FROM desk_card_votes v WHERE v.card_id = c.id AND v.actor = ${actor}) AS voted
    FROM desk_cards c
    LEFT JOIN articles a ON a.id = c.article_id
    LEFT JOIN publications p ON p.article_id = c.article_id
    WHERE ${where}
    ORDER BY c.run_date DESC, c.slot DESC, coalesce(p.score, 0) DESC, c.received_at DESC, c.id DESC`;
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const names = new Map((await listDepartments({ includeInactive: true }, db)).map((d) => [d.id, d.name]));
  const links = await db<{ card_id: number; idea_id: number; relation: "origin" | "source" | "related"; score: number | null; title: string; status: string; collaborators: Array<{ id: number; name: string }> }[]>`
    SELECT l.card_id::int AS card_id, l.idea_id::int AS idea_id, l.relation, l.score, i.title, i.status,
           coalesce((SELECT json_agg(json_build_object('id', pp.id, 'name', pp.name) ORDER BY ic.added_at) FROM desk_idea_collaborators ic JOIN desk_people pp ON pp.id = ic.person_id WHERE ic.idea_id = i.id), '[]') AS collaborators
    FROM desk_idea_cards l JOIN desk_ideas i ON i.id = l.idea_id
    WHERE l.card_id = ANY(${ids}::bigint[])
    ORDER BY l.score DESC NULLS LAST`;
  const claims = await claimsOf(ids, db);
  return rows.map((r): CardView => {
    const mine = links.filter((l) => l.card_id === r.id);
    const cardClaims = claims.get(r.id) ?? [];
    const collected = mine.find((l) => l.relation !== "related");
    return {
      id: r.id,
      slot: r.slot,
      runDate: r.run_date,
      url: r.url,
      quotedUrl: r.quoted_url,
      author: r.author,
      publishedAt: r.published_at?.toISOString() ?? null,
      receivedAt: r.received_at.toISOString(),
      title: r.pub_title || r.title,
      summary: r.summary,
      reason: r.reason,
      voices: r.voices,
      what: r.what,
      problem: r.problem,
      borrow: r.borrow,
      category: r.category,
      score: r.score === null ? null : Number(r.score),
      storyId: r.story_id,
      state: r.state,
      departments: r.departments.map((id) => ({ id, name: names.get(id) ?? id, note: r.department_notes[id] ?? null })),
      departmentsReviewed: r.departments_reviewed,
      dismissed: r.dismissed,
      collected: collected ? { ideaId: collected.idea_id, title: collected.title, relation: collected.relation as "origin" | "source" } : null,
      related: mine.filter((l) => l.relation === "related").slice(0, 3)
        .map((l) => ({ ideaId: l.idea_id, title: l.title, status: l.status, score: l.score ?? 0, collaborators: l.collaborators })),
      postText: r.post_text,
      digest: r.digest,
      likes: r.likes,
      views: r.views === null ? null : Number(r.views),
      also: r.also,
      pick: r.pick,
      votes: r.votes,
      voted: r.voted,
      claims: cardClaims,
      reached: reached(cardClaims, r.departments),
    };
  });
}

export interface TodayView {
  date: string;
  slots: Array<{
    slot: Slot;
    run: { runId: string; firstAt: string; lastAt: string; received: number; created: number; duplicates: number; rejected: number } | null;
    cards: CardView[];
    /** The batch's topics, 今天必看 first (topics.ts). */
    topics: TopicView[];
    counts: Record<CardState, number>;
  }>;
}

/** One Beijing day: both batches, with every card and its state; the page shows the selected ones. */
export async function today(day: string | undefined, actor: string, now = new Date()): Promise<TodayView> {
  const date = isDay(day) ? day : beijingDate(now);
  const cards = await readCards(sql`c.run_date = ${date}`, actor, now);
  const stories = [...new Set(cards.map((c) => c.storyId).filter((s): s is number => s !== null))];
  const earlier = stories.length ? await readCards(sql`p.story_id = ANY(${stories}::bigint[]) AND c.run_date < ${date}`, actor, now) : [];
  const topics = buildTopics(cards, earlier, await authorRecord(date));
  const runs = await sql<{ run_id: string; slot: Slot; first_at: Date; last_at: Date; received: number; created: number; duplicates: number; rejected: number }[]>`
    SELECT run_id, slot, first_at, last_at, received, created, duplicates, rejected FROM desk_runs WHERE run_date = ${date} ORDER BY first_at`;
  return {
    date,
    slots: SLOTS.map((slot) => {
      const mine = cards.filter((c) => c.slot === slot);
      const slotTopics = pickMustReads(topics.filter((tp) => tp.slot === slot));
      const counts: Record<CardState, number> = { processing: 0, selected: 0, not_selected: 0, failed: 0 };
      for (const c of mine) counts[c.state]++;
      const slotRuns = runs.filter((r) => r.slot === slot);
      const run = slotRuns.length ? {
        runId: slotRuns.at(-1)!.run_id,
        firstAt: slotRuns[0]!.first_at.toISOString(),
        lastAt: slotRuns.at(-1)!.last_at.toISOString(),
        received: slotRuns.reduce((n, r) => n + r.received, 0),
        created: slotRuns.reduce((n, r) => n + r.created, 0),
        duplicates: slotRuns.reduce((n, r) => n + r.duplicates, 0),
        rejected: slotRuns.reduce((n, r) => n + r.rejected, 0),
      } : null;
      return { slot, run, cards: mine, topics: slotTopics, counts };
    }),
  };
}

/** Cards by state over the last days, for the back office (没选上、待归类、处理失败) and the department pages. */
export async function cardsWhere(opts: { state?: CardState | "unassigned"; department?: string; days?: number }, actor: string, now = new Date()): Promise<CardView[]> {
  const days = Math.min(90, Math.max(1, Math.floor(opts.days ?? 14)));
  const since = beijingDate(new Date(now.getTime() - (days - 1) * 86_400_000));
  const conditions: Fragment[] = [sql`c.run_date >= ${since}`];
  // 部门页、待归类和今日页一样，打完分的都算（用户 12-01 定，攒够样本再按门槛收）。
  if (opts.state === "unassigned") conditions.push(sql`cardinality(c.departments) = 0 AND ${stateSql(now)} IN ('selected', 'not_selected')`);
  else if (opts.state) conditions.push(sql`${stateSql(now)} = ${opts.state}`);
  if (opts.department) conditions.push(sql`${opts.department} = ANY(c.departments) AND ${stateSql(now)} IN ('selected', 'not_selected')`);
  const where = conditions.reduce((a, b) => sql`${a} AND ${b}`);
  return readCards(where, actor, now);
}

export async function cardById(id: number, actor: string, now = new Date(), db: Db = sql): Promise<CardView> {
  const [card] = await readCards(sql`c.id = ${id}`, actor, now, db);
  if (!card) throw new DeskError(404, "not_found", "没有这张卡");
  return card;
}

/** 先不看 sets the whole topic aside for this person; the undo brings it back. */
export async function dismiss(id: number, actor: string, undo = false): Promise<{ id: number; dismissed: boolean }> {
  const ids = await siblings(sql, id);
  if (undo) await sql`DELETE FROM desk_card_dismissals WHERE card_id = ANY(${ids}::bigint[]) AND actor = ${actor}`;
  else for (const card of ids) await sql`INSERT INTO desk_card_dismissals (card_id, actor) VALUES (${card}, ${actor}) ON CONFLICT DO NOTHING`;
  return { id, dismissed: !undo };
}

const Pick = z.object({ pick: z.enum(["pin", "drop"]).nullable() });

/** The owner's word on 今天必看: always in (pin), never in (drop) or back to the rule (null), for the whole topic. */
export async function setPick(id: number, body: unknown): Promise<{ id: number; pick: "pin" | "drop" | null }> {
  const { pick } = Pick.parse(body);
  const ids = await siblings(sql, id);
  await sql`UPDATE desk_cards SET pick = ${pick}, updated_at = now() WHERE id = ANY(${ids}::bigint[])`;
  return { id, pick };
}
