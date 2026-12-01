// 有用 +1 and 我来认领 (PRD 7.5). A vote is one signed-in account's "worth a look", taken back by pressing
// again. A claim says "I'll try this in my step": who, which department and step, and one line on how. While
// only the owner signs in, a claim may name someone from the list (the colleague it stands in for).
// Three claims with one from a department the card is for reach the go threshold: the card goes into the
// idea library as 评估中 with the claimers on it, and the owner's 确认开工 moves it to 进行中.
// A topic is the cards the engine put in one event (one story): a vote or a claim counts once per topic,
// whichever of its cards it was made on (user, 2026-12-01: 按话题推).
import { z } from "zod";
import { sql, type Db } from "@aihot/backend/db";
import { DeskError } from "./common.ts";
import { activeDepartmentIds, selfPerson } from "./directory.ts";
import { changeStatus, collectCard, ideaDetail, record } from "./ideas.ts";

export const CLAIMS_TO_START = 3;

export interface ClaimView { id: number; personId: number | null; name: string; departmentId: string; step: string; line: string; at: string }

/** Whether a card's claims reach the go threshold; a card for no department needs only the number. */
export function reached(claims: ReadonlyArray<{ departmentId: string }>, departments: readonly string[]): boolean {
  return claims.length >= CLAIMS_TO_START && (!departments.length || claims.some((c) => departments.includes(c.departmentId)));
}

/** The cards of the card's topic, itself first; a card the engine has not put in an event is a topic alone. */
export async function siblings(db: Db, cardId: number): Promise<number[]> {
  const [card] = await db`SELECT 1 FROM desk_cards WHERE id = ${cardId}`;
  if (!card) throw new DeskError(404, "not_found", "没有这张卡");
  const rows = await db<{ id: number }[]>`
    SELECT c2.id::int AS id FROM desk_cards c
    JOIN publications p ON p.article_id = c.article_id AND p.story_id IS NOT NULL
    JOIN publications p2 ON p2.story_id = p.story_id
    JOIN desk_cards c2 ON c2.article_id = p2.article_id
    WHERE c.id = ${cardId} AND c2.id <> ${cardId}`;
  return [cardId, ...rows.map((r) => r.id)];
}

/** The departments any card of the topic is for. */
async function topicDepartments(db: Db, ids: number[]): Promise<string[]> {
  const rows = await db<{ departments: string[] }[]>`SELECT departments FROM desk_cards WHERE id = ANY(${ids}::bigint[])`;
  return [...new Set(rows.flatMap((r) => r.departments))];
}

async function topicClaims(db: Db, ids: number[]): Promise<ClaimView[]> {
  const byCard = await claimsOf(ids, db);
  return ids.flatMap((id) => byCard.get(id) ?? []).sort((a, b) => a.at.localeCompare(b.at) || a.id - b.id);
}

export async function vote(cardId: number, actor: string, undo = false): Promise<{ id: number; voted: boolean; votes: number }> {
  const ids = await siblings(sql, cardId);
  await sql`DELETE FROM desk_card_votes WHERE card_id = ANY(${ids}::bigint[]) AND actor = ${actor}`;
  if (!undo) await sql`INSERT INTO desk_card_votes (card_id, actor) VALUES (${cardId}, ${actor})`;
  const [{ n }] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM desk_card_votes WHERE card_id = ANY(${ids}::bigint[])`;
  return { id: cardId, voted: !undo, votes: n };
}

export async function claimsOf(cardIds: number[], db: Db = sql): Promise<Map<number, ClaimView[]>> {
  const rows = await db<{ card_id: number; id: number; person_id: number | null; name: string; department_id: string; step: string; line: string; at: Date }[]>`
    SELECT card_id::int AS card_id, id::int AS id, person_id::int AS person_id, name, department_id, step, line, at
    FROM desk_card_claims WHERE card_id = ANY(${cardIds}::bigint[]) ORDER BY at, id`;
  const out = new Map<number, ClaimView[]>();
  for (const r of rows) {
    const list = out.get(r.card_id) ?? [];
    list.push({ id: r.id, personId: r.person_id, name: r.name, departmentId: r.department_id, step: r.step, line: r.line, at: r.at.toISOString() });
    out.set(r.card_id, list);
  }
  return out;
}

const ClaimIn = z.object({
  personId: z.number().int().positive().optional(),
  department: z.string().min(1).max(40),
  step: z.string().trim().min(1).max(60),
  line: z.string().trim().min(1).max(200),
});

/** 我来认领. The same person claiming again rewrites their line; reaching the threshold files the idea. */
export async function claim(cardId: number, body: unknown, actor: string, adminName: string): Promise<{ claims: ClaimView[]; reached: boolean; ideaId: number | null }> {
  const input = ClaimIn.parse(body);
  const ids = await siblings(sql, cardId);
  await sql.begin(async (tx) => {
    if (!(await activeDepartmentIds(tx)).has(input.department)) throw new DeskError(400, "invalid_request", "没有这个部门");
    let person: { id: number; name: string } | null = null;
    if (input.personId) {
      const [p] = await tx<{ id: number; name: string }[]>`SELECT id::int AS id, name FROM desk_people WHERE id = ${input.personId} AND active`;
      if (!p) throw new DeskError(400, "invalid_request", "名单里没有这个人，或者已经停用");
      person = p;
    } else {
      const me = await selfPerson(actor, tx);
      person = me ? { id: me.id, name: me.name } : null;
    }
    const claimant = person ? `person:${person.id}` : actor;
    await tx`DELETE FROM desk_card_claims WHERE card_id = ANY(${ids}::bigint[]) AND card_id <> ${cardId} AND claimant = ${claimant}`;
    await tx`
      INSERT INTO desk_card_claims (card_id, claimant, person_id, name, department_id, step, line, actor)
      VALUES (${cardId}, ${claimant}, ${person?.id ?? null}, ${person?.name ?? adminName}, ${input.department}, ${input.step}, ${input.line}, ${actor})
      ON CONFLICT (card_id, claimant) DO UPDATE SET department_id = excluded.department_id, step = excluded.step, line = excluded.line, actor = excluded.actor, at = now()`;
  });
  const claims = await topicClaims(sql, ids);
  const isReached = reached(claims, await topicDepartments(sql, ids));
  const ideaId = isReached ? await fileIdea(cardId, ids, claims, actor, "evaluating") : null;
  return { claims, reached: isReached, ideaId };
}

export async function withdrawClaim(cardId: number, claimId: number): Promise<{ claims: ClaimView[] }> {
  const ids = await siblings(sql, cardId);
  await sql`DELETE FROM desk_card_claims WHERE id = ${claimId} AND card_id = ANY(${ids}::bigint[])`;
  return { claims: await topicClaims(sql, ids) };
}

/** 确认开工: only a topic at the threshold; its idea moves to 进行中 with the claimers on it. */
export async function startWork(cardId: number, actor: string): Promise<{ ideaId: number }> {
  const ids = await siblings(sql, cardId);
  const claims = await topicClaims(sql, ids);
  if (!reached(claims, await topicDepartments(sql, ids))) throw new DeskError(409, "not_reached", `还没到开工标准：要 ${CLAIMS_TO_START} 人认领，其中 1 位来自对口部门`);
  return { ideaId: await fileIdea(cardId, ids, claims, actor, "doing") };
}

/** The topic's idea (the one a card of it is already in, else one made from this card), with the claimers as
 *  collaborators, moved to `to` unless it is already there or further on. */
async function fileIdea(cardId: number, ids: number[], claims: ClaimView[], actor: string, to: "evaluating" | "doing"): Promise<number> {
  const [filed] = await sql<{ idea_id: number; card_id: number }[]>`
    SELECT idea_id::int AS idea_id, card_id::int AS card_id FROM desk_idea_cards WHERE card_id = ANY(${ids}::bigint[]) AND relation <> 'related' ORDER BY added_at LIMIT 1`;
  const { ideaId } = filed
    ? (filed.card_id === cardId ? { ideaId: filed.idea_id } : await collectCard(cardId, { mode: "append", ideaId: filed.idea_id }, actor))
    : await collectCard(cardId, {}, actor);
  await sql.begin(async (tx) => {
    const me = await selfPerson(actor, tx);
    for (const c of claims) {
      if (!c.personId) continue;
      const added = await tx`INSERT INTO desk_idea_collaborators (idea_id, person_id) VALUES (${ideaId}, ${c.personId}) ON CONFLICT DO NOTHING RETURNING 1`;
      if (added.length) await record(tx, ideaId, "collaborator_added", { personId: c.personId, name: c.name, via: "claim", cardId }, actor, me?.id ?? null);
    }
  });
  const idea = await ideaDetail(ideaId);
  const order = ["idea", "evaluating", "doing", "done"] as const;
  const at = order.indexOf(idea.status as (typeof order)[number]);
  if (at >= 0 && at < order.indexOf(to) && idea.nextStatuses.includes(to)) {
    await changeStatus(ideaId, { version: idea.version, to, note: to === "doing" ? "认领达标，确认开工" : `认领够 ${CLAIMS_TO_START} 人，进入评估` }, actor);
  }
  return ideaId;
}
