// The idea library: project cards with a proposer, collaborators, departments, a status and a next step.
// Every change is one transaction with its event, so the history always matches the card. Writes carry
// the version the page read; a stale one answers 409 and the page reloads instead of overwriting.
import { z } from "zod";
import { sql, type Db } from "@aihot/backend/db";
import { DeskError } from "./common.ts";
import { assertPeople, keepActiveDepartments, listDepartments, selfPerson } from "./directory.ts";
import { queueDraft } from "./drafts.ts";
import { likeness, RELATED_AT } from "./text.ts";

type Fragment = ReturnType<typeof sql>;

export const STATUSES = ["idea", "evaluating", "doing", "done", "shelved"] as const;
export type Status = (typeof STATUSES)[number];
export const STATUS_LABELS: Record<Status, string> = { idea: "想法", evaluating: "评估中", doing: "进行中", done: "已落地", shelved: "搁置" };

/**
 * Where a card may go from each status. Forward and back between 想法, 评估中 and 进行中; 已落地 only from
 * 进行中 and back to it (重新打开); anything can be shelved, and a shelved card returns where it was.
 */
export function nextStatuses(status: Status, shelvedFrom: Status | null): Status[] {
  switch (status) {
    case "idea": return ["evaluating", "doing", "shelved"];
    case "evaluating": return ["idea", "doing", "shelved"];
    case "doing": return ["evaluating", "done", "shelved"];
    case "done": return ["doing", "shelved"];
    case "shelved": return [shelvedFrom ?? "idea"];
  }
}

export interface IdeaSummary {
  id: number;
  title: string;
  summary: string;
  status: Status;
  shelvedFrom: Status | null;
  origin: "card" | "manual";
  proposer: { id: number; name: string; active: boolean } | null;
  proposerNote: string | null;
  collaborators: Array<{ id: number; name: string; active: boolean; departmentId: string | null; contact: string | null }>;
  departments: Array<{ id: string; name: string }>;
  nextStep: string | null;
  nextOwner: { id: number; name: string } | null;
  nextDue: string | null;
  cardCount: number;
  /** The authors of the posts it came from, as the Bot wrote them ("@handle Name"). */
  sources: string[];
  version: number;
  createdAt: string;
  updatedAt: string;
}

interface IdeaRow {
  id: number;
  title: string;
  summary: string;
  status: Status;
  shelved_from: Status | null;
  origin: "card" | "manual";
  proposer_id: number | null;
  proposer_name: string | null;
  proposer_active: boolean | null;
  proposer_note: string | null;
  departments: string[];
  next_step: string | null;
  next_owner_id: number | null;
  next_owner_name: string | null;
  next_due: string | null;
  card_count: number;
  sources: string[];
  version: number;
  created_at: Date;
  updated_at: Date;
}

async function readIdeas(where: Fragment, db: Db = sql): Promise<IdeaSummary[]> {
  const rows = await db<IdeaRow[]>`
    SELECT i.id::int AS id, i.title, i.summary, i.status, i.shelved_from, i.origin, i.proposer_id::int AS proposer_id,
           pr.name AS proposer_name, pr.active AS proposer_active, i.proposer_note, i.departments, i.next_step,
           i.next_owner_id::int AS next_owner_id, nx.name AS next_owner_name, to_char(i.next_due, 'YYYY-MM-DD') AS next_due,
           (SELECT count(*)::int FROM desk_idea_cards l WHERE l.idea_id = i.id AND l.relation <> 'related') AS card_count,
           coalesce((SELECT array_agg(DISTINCT c.author ORDER BY c.author) FROM desk_idea_cards l JOIN desk_cards c ON c.id = l.card_id
                     WHERE l.idea_id = i.id AND l.relation <> 'related' AND c.author IS NOT NULL), '{}') AS sources,
           i.version, i.created_at, i.updated_at
    FROM desk_ideas i
    LEFT JOIN desk_people pr ON pr.id = i.proposer_id
    LEFT JOIN desk_people nx ON nx.id = i.next_owner_id
    WHERE ${where}
    ORDER BY i.updated_at DESC, i.id DESC`;
  if (!rows.length) return [];
  const names = new Map((await listDepartments({ includeInactive: true }, db)).map((d) => [d.id, d.name]));
  const people = await db<{ idea_id: number; id: number; name: string; active: boolean; department_id: string | null; contact: string | null }[]>`
    SELECT c.idea_id::int AS idea_id, p.id::int AS id, p.name, p.active, p.department_id, p.contact
    FROM desk_idea_collaborators c JOIN desk_people p ON p.id = c.person_id
    WHERE c.idea_id = ANY(${rows.map((r) => r.id)}::bigint[]) ORDER BY c.added_at`;
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    summary: r.summary,
    status: r.status,
    shelvedFrom: r.shelved_from,
    origin: r.origin,
    proposer: r.proposer_id ? { id: r.proposer_id, name: r.proposer_name!, active: r.proposer_active! } : null,
    proposerNote: r.proposer_note,
    collaborators: people.filter((p) => p.idea_id === r.id).map((p) => ({ id: p.id, name: p.name, active: p.active, departmentId: p.department_id, contact: p.contact })),
    departments: r.departments.map((id) => ({ id, name: names.get(id) ?? id })),
    nextStep: r.next_step,
    nextOwner: r.next_owner_id ? { id: r.next_owner_id, name: r.next_owner_name! } : null,
    nextDue: r.next_due,
    cardCount: r.card_count,
    sources: r.sources,
    version: r.version,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
  }));
}

export async function listIdeas(opts: { status?: string; department?: string; person?: number; q?: string }): Promise<IdeaSummary[]> {
  const conditions: Fragment[] = [sql`true`];
  if (opts.status && (STATUSES as readonly string[]).includes(opts.status)) conditions.push(sql`i.status = ${opts.status}`);
  if (opts.department) conditions.push(sql`${opts.department} = ANY(i.departments)`);
  if (opts.person) {
    conditions.push(sql`(i.proposer_id = ${opts.person} OR i.next_owner_id = ${opts.person}
      OR EXISTS (SELECT 1 FROM desk_idea_collaborators c WHERE c.idea_id = i.id AND c.person_id = ${opts.person}))`);
  }
  const ideas = await readIdeas(conditions.reduce((a, b) => sql`${a} AND ${b}`));
  const q = opts.q?.trim();
  if (!q) return ideas;
  return ideas
    .map((i) => ({ i, s: Math.max(likeness(q, `${i.title} ${i.summary}`), i.title.includes(q) || i.summary.includes(q) ? 1 : 0) }))
    .filter((x) => x.s >= 0.12)
    .sort((a, b) => b.s - a.s)
    .map((x) => x.i);
}

export interface IdeaEvent { id: number; kind: string; data: Record<string, unknown>; actor: string; person: string | null; at: string }
export interface DraftView {
  id: number;
  version: number;
  author: "model" | "human";
  status: "queued" | "ready" | "failed" | "candidate";
  content: DraftContent | null;
  error: string | null;
  createdAt: string;
}
export interface DraftContent {
  scenarios: Array<{ department: string; step: string; how: string }>;
  dataToTry: string;
  firstStep: string;
  needs: string;
  risks: string;
}

export interface IdeaDetail extends IdeaSummary {
  collectedBy: { id: number; name: string } | null;
  createdBy: string;
  nextStatuses: Status[];
  events: IdeaEvent[];
  drafts: DraftView[];
  cards: Array<{ id: number; relation: "origin" | "source" | "related"; score: number | null; title: string; url: string; author: string | null; runDate: string; what: string | null }>;
}

export async function ideaDetail(id: number, db: Db = sql): Promise<IdeaDetail> {
  const [idea] = await readIdeas(sql`i.id = ${id}`, db);
  if (!idea) throw new DeskError(404, "not_found", "没有这条想法");
  const [extra] = await db<{ collected_by: number | null; collector: string | null; created_by: string }[]>`
    SELECT i.collected_by::int AS collected_by, p.name AS collector, i.created_by FROM desk_ideas i LEFT JOIN desk_people p ON p.id = i.collected_by WHERE i.id = ${id}`;
  const events = await db<{ id: number; kind: string; data: Record<string, unknown>; actor: string; person: string | null; at: Date }[]>`
    SELECT e.id::int AS id, e.kind, e.data, e.actor, p.name AS person, e.at FROM desk_idea_events e LEFT JOIN desk_people p ON p.id = e.person_id
    WHERE e.idea_id = ${id} ORDER BY e.at DESC, e.id DESC LIMIT 200`;
  const drafts = await db<{ id: number; version: number; author: "model" | "human"; status: DraftView["status"]; content: DraftContent | null; error: string | null; created_at: Date }[]>`
    SELECT id::int AS id, version, author, status, content, error, created_at FROM desk_idea_drafts WHERE idea_id = ${id} ORDER BY version DESC`;
  const cards = await db<{ id: number; relation: "origin" | "source" | "related"; score: number | null; title: string; pub_title: string | null; url: string; author: string | null; run_date: string; what: string | null }[]>`
    SELECT c.id::int AS id, l.relation, l.score, c.title, p.title AS pub_title, c.url, c.author, to_char(c.run_date, 'YYYY-MM-DD') AS run_date, c.what
    FROM desk_idea_cards l JOIN desk_cards c ON c.id = l.card_id LEFT JOIN publications p ON p.article_id = c.article_id
    WHERE l.idea_id = ${id}
    ORDER BY CASE l.relation WHEN 'origin' THEN 0 WHEN 'source' THEN 1 ELSE 2 END, l.score DESC NULLS LAST, c.received_at DESC`;
  return {
    ...idea,
    collectedBy: extra!.collected_by ? { id: extra!.collected_by, name: extra!.collector! } : null,
    createdBy: extra!.created_by,
    nextStatuses: nextStatuses(idea.status, idea.shelvedFrom),
    events: events.map((e) => ({ ...e, at: e.at.toISOString() })),
    drafts: drafts.map((d) => ({ id: d.id, version: d.version, author: d.author, status: d.status, content: d.content, error: d.error, createdAt: d.created_at.toISOString() })),
    cards: cards.map((c) => ({ id: c.id, relation: c.relation, score: c.score, title: c.pub_title || c.title, url: c.url, author: c.author, runDate: c.run_date, what: c.what })),
  };
}

export async function record(db: Db, ideaId: number, kind: string, data: Record<string, unknown>, actor: string, personId: number | null) {
  await db`INSERT INTO desk_idea_events (idea_id, kind, data, actor, person_id) VALUES (${ideaId}, ${kind}, ${db.json(data as never)}, ${actor}, ${personId})`;
}

const ids = z.array(z.number().int().positive()).max(30);
const IdeaIn = z.object({
  title: z.string().trim().min(1).max(120),
  summary: z.string().trim().max(500).default(""),
  proposerId: z.number().int().positive().nullish(),
  proposerNote: z.string().trim().max(80).nullish(),
  collaboratorIds: ids.default([]),
  departments: z.array(z.string().max(40)).max(13).default([]),
  nextStep: z.string().trim().max(300).nullish(),
  nextOwnerId: z.number().int().positive().nullish(),
  nextDue: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
});

/** 提一个想法: entered by hand; the draft is queued with it. */
export async function createIdea(body: unknown, actor: string): Promise<IdeaDetail> {
  const input = IdeaIn.parse(body);
  const id = await sql.begin(async (tx) => {
    const me = await selfPerson(actor, tx);
    await assertPeople([input.proposerId, input.nextOwnerId, ...input.collaboratorIds].filter((x): x is number => !!x), tx);
    const departments = await keepActiveDepartments(input.departments, tx);
    const [row] = await tx<{ id: number }[]>`
      INSERT INTO desk_ideas (title, summary, origin, proposer_id, proposer_note, collected_by, departments, next_step, next_owner_id, next_due, created_by)
      VALUES (${input.title}, ${input.summary}, 'manual', ${input.proposerId ?? me?.id ?? null}, ${input.proposerNote ?? null}, ${me?.id ?? null},
        ${departments}, ${input.nextStep ?? null}, ${input.nextOwnerId ?? null}, ${input.nextDue ?? null}, ${actor})
      RETURNING id::int AS id`;
    for (const person of new Set(input.collaboratorIds)) await tx`INSERT INTO desk_idea_collaborators (idea_id, person_id) VALUES (${row!.id}, ${person})`;
    await record(tx, row!.id, "created", { origin: "manual" }, actor, me?.id ?? null);
    await linkRelatedCards(row!.id, `${input.title} ${input.summary}`, tx);
    await queueDraft(row!.id, actor, tx);
    return row!.id;
  });
  return ideaDetail(id);
}

const Collect = z.object({ mode: z.enum(["new", "append"]).default("new"), ideaId: z.number().int().positive().optional() });

/**
 * 收进想法库. A card goes into one idea only: pressing again, or a retried request, opens the idea it is
 * already in. `append` adds it to an existing idea as another source instead of starting one.
 */
export async function collectCard(cardId: number, body: unknown, actor: string): Promise<{ ideaId: number; created: boolean }> {
  const input = Collect.parse(body ?? {});
  return sql.begin(async (tx) => {
    const [card] = await tx<{ id: number; title: string; pub_title: string | null; what: string | null; summary: string | null; departments: string[] }[]>`
      SELECT c.id::int AS id, c.title, p.title AS pub_title, c.what, p.summary, c.departments
      FROM desk_cards c LEFT JOIN publications p ON p.article_id = c.article_id WHERE c.id = ${cardId} FOR UPDATE OF c`;
    if (!card) throw new DeskError(404, "not_found", "没有这张卡");
    const [already] = await tx<{ idea_id: number }[]>`SELECT idea_id::int AS idea_id FROM desk_idea_cards WHERE card_id = ${cardId} AND relation <> 'related'`;
    if (already) return { ideaId: already.idea_id, created: false };
    const me = await selfPerson(actor, tx);
    if (input.mode === "append") {
      if (!input.ideaId) throw new DeskError(400, "invalid_request", "追加要指定想法");
      const [idea] = await tx`SELECT 1 FROM desk_ideas WHERE id = ${input.ideaId} FOR UPDATE`;
      if (!idea) throw new DeskError(404, "not_found", "没有这条想法");
      await tx`
        INSERT INTO desk_idea_cards (idea_id, card_id, relation, added_by) VALUES (${input.ideaId}, ${cardId}, 'source', ${actor})
        ON CONFLICT (idea_id, card_id) DO UPDATE SET relation = 'source', added_by = excluded.added_by, added_at = now()`;
      await tx`UPDATE desk_ideas SET version = version + 1, updated_at = now() WHERE id = ${input.ideaId}`;
      await record(tx, input.ideaId, "source_added", { cardId, title: card.pub_title || card.title }, actor, me?.id ?? null);
      return { ideaId: input.ideaId, created: false };
    }
    const title = (card.pub_title || card.title).slice(0, 120);
    const summary = (card.what || card.summary || "").slice(0, 500);
    const departments = await keepActiveDepartments(card.departments, tx);
    const [row] = await tx<{ id: number }[]>`
      INSERT INTO desk_ideas (title, summary, origin, proposer_note, collected_by, departments, created_by)
      VALUES (${title}, ${summary}, 'card', 'Grok 推荐', ${me?.id ?? null}, ${departments}, ${actor})
      RETURNING id::int AS id`;
    await tx`INSERT INTO desk_idea_cards (idea_id, card_id, relation, added_by) VALUES (${row!.id}, ${cardId}, 'origin', ${actor})`;
    await tx`DELETE FROM desk_idea_cards WHERE card_id = ${cardId} AND relation = 'related'`;
    await record(tx, row!.id, "created", { origin: "card", cardId }, actor, me?.id ?? null);
    await linkRelatedCards(row!.id, `${title} ${summary}`, tx, cardId);
    await queueDraft(row!.id, actor, tx);
    return { ideaId: row!.id, created: true };
  });
}

const Patch = z.object({
  version: z.number().int().positive(),
  title: z.string().trim().min(1).max(120).optional(),
  summary: z.string().trim().max(500).optional(),
  proposerId: z.number().int().positive().nullable().optional(),
  collaboratorIds: ids.optional(),
  departments: z.array(z.string().max(40)).max(13).optional(),
  nextStep: z.string().trim().max(300).nullable().optional(),
  nextOwnerId: z.number().int().positive().nullable().optional(),
  nextDue: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
});

async function lockVersion(tx: Db, id: number, version: number) {
  const [row] = await tx<{ version: number; status: Status; shelved_from: Status | null; proposer_id: number | null; next_owner_id: number | null }[]>`
    SELECT version, status, shelved_from, proposer_id::int AS proposer_id, next_owner_id::int AS next_owner_id FROM desk_ideas WHERE id = ${id} FOR UPDATE`;
  if (!row) throw new DeskError(404, "not_found", "没有这条想法");
  if (row.version !== version) throw new DeskError(409, "conflict", "这条想法刚被改过，刷新后再改");
  return row;
}

export async function updateIdea(id: number, body: unknown, actor: string): Promise<IdeaDetail> {
  const patch = Patch.parse(body);
  await sql.begin(async (tx) => {
    const current = await lockVersion(tx, id, patch.version);
    const me = await selfPerson(actor, tx);
    const existing = new Set([current.proposer_id, current.next_owner_id].filter((x): x is number => !!x));
    const before = await tx<{ person_id: number }[]>`SELECT person_id::int AS person_id FROM desk_idea_collaborators WHERE idea_id = ${id}`;
    for (const b of before) existing.add(b.person_id);
    await assertPeople([patch.proposerId, patch.nextOwnerId, ...(patch.collaboratorIds ?? [])].filter((x): x is number => !!x), tx, existing);
    const changed: string[] = [];
    if (patch.title !== undefined) { await tx`UPDATE desk_ideas SET title = ${patch.title} WHERE id = ${id}`; changed.push("title"); }
    if (patch.summary !== undefined) { await tx`UPDATE desk_ideas SET summary = ${patch.summary} WHERE id = ${id}`; changed.push("summary"); }
    if (patch.proposerId !== undefined) { await tx`UPDATE desk_ideas SET proposer_id = ${patch.proposerId} WHERE id = ${id}`; changed.push("proposer"); }
    if (patch.departments !== undefined) {
      await tx`UPDATE desk_ideas SET departments = ${await keepActiveDepartments(patch.departments, tx)} WHERE id = ${id}`;
      changed.push("departments");
    }
    if (patch.nextStep !== undefined || patch.nextOwnerId !== undefined || patch.nextDue !== undefined) {
      await tx`
        UPDATE desk_ideas SET
          next_step = ${patch.nextStep === undefined ? sql`next_step` : sql`${patch.nextStep}`},
          next_owner_id = ${patch.nextOwnerId === undefined ? sql`next_owner_id` : sql`${patch.nextOwnerId}`},
          next_due = ${patch.nextDue === undefined ? sql`next_due` : sql`${patch.nextDue}::date`}
        WHERE id = ${id}`;
      await record(tx, id, "next_step", { text: patch.nextStep, ownerId: patch.nextOwnerId, due: patch.nextDue }, actor, me?.id ?? null);
    }
    if (patch.collaboratorIds !== undefined) {
      const want = new Set(patch.collaboratorIds);
      const had = new Set(before.map((b) => b.person_id));
      for (const p of want) if (!had.has(p)) {
        await tx`INSERT INTO desk_idea_collaborators (idea_id, person_id) VALUES (${id}, ${p})`;
        await record(tx, id, "collaborator_added", { personId: p }, actor, me?.id ?? null);
      }
      for (const p of had) if (!want.has(p)) {
        await tx`DELETE FROM desk_idea_collaborators WHERE idea_id = ${id} AND person_id = ${p}`;
        await record(tx, id, "collaborator_removed", { personId: p }, actor, me?.id ?? null);
      }
    }
    if (changed.length) await record(tx, id, "edited", { fields: changed }, actor, me?.id ?? null);
    await tx`UPDATE desk_ideas SET version = version + 1, updated_at = now() WHERE id = ${id}`;
  });
  return ideaDetail(id);
}

const StatusChange = z.object({ version: z.number().int().positive(), to: z.enum(STATUSES), note: z.string().trim().max(300).optional() });

export async function changeStatus(id: number, body: unknown, actor: string): Promise<IdeaDetail> {
  const input = StatusChange.parse(body);
  await sql.begin(async (tx) => {
    const current = await lockVersion(tx, id, input.version);
    if (!nextStatuses(current.status, current.shelved_from).includes(input.to)) {
      throw new DeskError(409, "invalid_transition", `「${STATUS_LABELS[current.status]}」不能直接改成「${STATUS_LABELS[input.to]}」`);
    }
    const shelvedFrom = input.to === "shelved" ? current.status : null;
    await tx`UPDATE desk_ideas SET status = ${input.to}, shelved_from = ${shelvedFrom}, version = version + 1, updated_at = now() WHERE id = ${id}`;
    const me = await selfPerson(actor, tx);
    await record(tx, id, "status", { from: current.status, to: input.to, note: input.note ?? null }, actor, me?.id ?? null);
  });
  return ideaDetail(id);
}

const Note = z.object({ text: z.string().trim().min(1).max(2000) });

export async function addNote(id: number, body: unknown, actor: string): Promise<IdeaDetail> {
  const input = Note.parse(body);
  await sql.begin(async (tx) => {
    const [row] = await tx`SELECT 1 FROM desk_ideas WHERE id = ${id} FOR UPDATE`;
    if (!row) throw new DeskError(404, "not_found", "没有这条想法");
    const me = await selfPerson(actor, tx);
    await record(tx, id, "note", { text: input.text }, actor, me?.id ?? null);
    await tx`UPDATE desk_ideas SET version = version + 1, updated_at = now() WHERE id = ${id}`;
  });
  return ideaDetail(id);
}

/** Related cards of the last 14 days for a new idea, by likeness of its text to theirs. */
async function linkRelatedCards(ideaId: number, text: string, db: Db, skipCard?: number) {
  const cards = await db<{ id: number; text: string }[]>`
    SELECT c.id::int AS id, concat_ws(' ', c.title, p.title, c.what, p.summary) AS text
    FROM desk_cards c LEFT JOIN publications p ON p.article_id = c.article_id
    WHERE c.received_at > now() - interval '14 days'
      AND NOT EXISTS (SELECT 1 FROM desk_idea_cards l WHERE l.card_id = c.id AND l.relation <> 'related')`;
  const scored = cards.filter((c) => c.id !== skipCard).map((c) => ({ id: c.id, s: likeness(text, c.text) })).filter((c) => c.s >= RELATED_AT)
    .sort((a, b) => b.s - a.s).slice(0, 10);
  for (const c of scored) {
    await db`INSERT INTO desk_idea_cards (idea_id, card_id, relation, score) VALUES (${ideaId}, ${c.id}, 'related', ${c.s}) ON CONFLICT (idea_id, card_id) DO NOTHING`;
  }
}

/** Related ideas for a card the engine selected (the sweep): the three most alike above the threshold. */
export async function linkRelatedIdeas(cardId: number, text: string, db: Db = sql): Promise<number> {
  const ideas = await db<{ id: number; text: string }[]>`SELECT id::int AS id, concat_ws(' ', title, summary) AS text FROM desk_ideas`;
  const scored = ideas.map((i) => ({ id: i.id, s: likeness(text, i.text) })).filter((i) => i.s >= RELATED_AT).sort((a, b) => b.s - a.s).slice(0, 3);
  for (const i of scored) {
    await db`INSERT INTO desk_idea_cards (idea_id, card_id, relation, score) VALUES (${i.id}, ${cardId}, 'related', ${i.s}) ON CONFLICT (idea_id, card_id) DO NOTHING`;
  }
  return scored.length;
}
