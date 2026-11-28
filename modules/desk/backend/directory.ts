// Departments and people. Both are referenced by stable ids: a renamed department or a person who left
// keeps every past card, idea and event pointing at them. Neither is ever deleted, only deactivated.
// A site's own department names live in its database, not in the repository.
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { sql, type Db } from "@aihot/backend/db";
import { DeskError } from "./common.ts";

/** A common company layout; the admin renames, reorders, adds or deactivates them. */
export const DEFAULT_DEPARTMENTS: ReadonlyArray<{ id: string; name: string }> = [
  { id: "exec", name: "总经办" },
  { id: "sales", name: "销售" },
  { id: "marketing", name: "市场" },
  { id: "presales", name: "售前" },
  { id: "delivery", name: "项目交付" },
  { id: "ops", name: "运维" },
  { id: "service", name: "客服" },
  { id: "rnd", name: "研发" },
  { id: "product", name: "产品" },
  { id: "finance", name: "财务" },
  { id: "hr", name: "人事" },
  { id: "admin", name: "行政" },
  { id: "purchasing", name: "采购" },
];

export interface Department { id: string; name: string; sort: number; active: boolean }
export interface Person {
  id: number;
  name: string;
  departmentId: string | null;
  contact: string | null;
  note: string | null;
  account: string | null;
  active: boolean;
}

/** The defaults, the first time anything reads the list. */
export async function ensureDepartments(db: Db = sql): Promise<void> {
  const [{ count }] = await db<{ count: number }[]>`SELECT count(*)::int AS count FROM desk_departments`;
  if (count > 0) return;
  for (const [i, d] of DEFAULT_DEPARTMENTS.entries()) {
    await db`INSERT INTO desk_departments (id, name, sort) VALUES (${d.id}, ${d.name}, ${(i + 1) * 10}) ON CONFLICT (id) DO NOTHING`;
  }
}

export async function listDepartments(opts: { includeInactive?: boolean } = {}, db: Db = sql): Promise<Department[]> {
  await ensureDepartments(db);
  return db<Department[]>`
    SELECT id, name, sort, active FROM desk_departments
    WHERE ${opts.includeInactive ? sql`true` : sql`active`} ORDER BY sort, name`;
}

export async function activeDepartmentIds(db: Db = sql): Promise<Set<string>> {
  return new Set((await listDepartments({}, db)).map((d) => d.id));
}

const DepartmentIn = z.object({ name: z.string().trim().min(1).max(40), sort: z.number().int().min(0).max(100000).optional() });
const DepartmentPatch = z.object({
  name: z.string().trim().min(1).max(40).optional(),
  sort: z.number().int().min(0).max(100000).optional(),
  active: z.boolean().optional(),
});

export async function createDepartment(body: unknown): Promise<Department> {
  const input = DepartmentIn.parse(body);
  await ensureDepartments();
  const [{ next }] = await sql<{ next: number }[]>`SELECT coalesce(max(sort), 0) + 10 AS next FROM desk_departments`;
  const [row] = await sql<Department[]>`
    INSERT INTO desk_departments (id, name, sort) VALUES (${`d-${randomBytes(4).toString("hex")}`}, ${input.name}, ${input.sort ?? next})
    RETURNING id, name, sort, active`;
  return row!;
}

export async function updateDepartment(id: string, body: unknown): Promise<Department> {
  const patch = DepartmentPatch.parse(body);
  const [row] = await sql<Department[]>`
    UPDATE desk_departments SET
      name = coalesce(${patch.name ?? null}, name),
      sort = coalesce(${patch.sort ?? null}::int, sort),
      active = coalesce(${patch.active ?? null}::boolean, active),
      updated_at = now()
    WHERE id = ${id} RETURNING id, name, sort, active`;
  if (!row) throw new DeskError(404, "not_found", "没有这个部门");
  return row;
}

const personColumns = sql`id::int AS id, name, department_id AS "departmentId", contact, note, account, active`;

export async function listPeople(opts: { includeInactive?: boolean } = {}): Promise<Person[]> {
  return sql<Person[]>`
    SELECT ${personColumns} FROM desk_people
    WHERE ${opts.includeInactive ? sql`true` : sql`active`} ORDER BY active DESC, name`;
}

const PersonIn = z.object({
  name: z.string().trim().min(1).max(40),
  departmentId: z.string().max(40).nullish(),
  contact: z.string().trim().max(200).nullish(),
  note: z.string().trim().max(500).nullish(),
  /** "this is me": binds the signed-in account to the person. */
  isMe: z.boolean().optional(),
});
const PersonPatch = PersonIn.partial().extend({ active: z.boolean().optional() });

async function assertDepartment(id: string | null | undefined, db: Db) {
  if (!id) return;
  await ensureDepartments(db);
  const [row] = await db`SELECT 1 FROM desk_departments WHERE id = ${id}`;
  if (!row) throw new DeskError(400, "invalid_request", "部门不存在");
}

export async function createPerson(body: unknown, actor: string): Promise<Person> {
  const input = PersonIn.parse(body);
  return sql.begin(async (tx) => {
    await assertDepartment(input.departmentId, tx);
    if (input.isMe) await tx`UPDATE desk_people SET account = NULL, updated_at = now() WHERE account = ${actor}`;
    const [row] = await tx<Person[]>`
      INSERT INTO desk_people (name, department_id, contact, note, account)
      VALUES (${input.name}, ${input.departmentId ?? null}, ${input.contact ?? null}, ${input.note ?? null}, ${input.isMe ? actor : null})
      RETURNING ${personColumns}`;
    return row!;
  });
}

export async function updatePerson(id: number, body: unknown, actor: string): Promise<Person> {
  const patch = PersonPatch.parse(body);
  return sql.begin(async (tx) => {
    await assertDepartment(patch.departmentId, tx);
    if (patch.isMe === true) await tx`UPDATE desk_people SET account = NULL, updated_at = now() WHERE account = ${actor} AND id <> ${id}`;
    const account = patch.isMe === undefined ? sql`account` : patch.isMe ? sql`${actor}` : sql`CASE WHEN account = ${actor} THEN NULL ELSE account END`;
    const [row] = await tx<Person[]>`
      UPDATE desk_people SET
        name = coalesce(${patch.name ?? null}, name),
        department_id = ${patch.departmentId === undefined ? sql`department_id` : sql`${patch.departmentId}`},
        contact = ${patch.contact === undefined ? sql`contact` : sql`${patch.contact}`},
        note = ${patch.note === undefined ? sql`note` : sql`${patch.note}`},
        active = coalesce(${patch.active ?? null}::boolean, active),
        account = ${account},
        updated_at = now()
      WHERE id = ${id} RETURNING ${personColumns}`;
    if (!row) throw new DeskError(404, "not_found", "没有这个人");
    return row;
  });
}

/** The person the signed-in account is, if the admin marked one as themselves. */
export async function selfPerson(actor: string, db: Db = sql): Promise<Person | null> {
  const [row] = await db<Person[]>`SELECT ${personColumns} FROM desk_people WHERE account = ${actor}`;
  return row ?? null;
}

/** Fails unless every id is a person (active ones only, unless `allowInactive` keeps an existing reference). */
export async function assertPeople(ids: number[], db: Db, allowInactive: ReadonlySet<number> = new Set()): Promise<void> {
  if (!ids.length) return;
  const rows = await db<{ id: number; active: boolean }[]>`SELECT id::int AS id, active FROM desk_people WHERE id = ANY(${ids}::bigint[])`;
  const found = new Map(rows.map((r) => [r.id, r.active]));
  for (const id of ids) {
    if (!found.has(id)) throw new DeskError(400, "invalid_request", `名单里没有 #${id}`);
    if (!found.get(id) && !allowInactive.has(id)) throw new DeskError(400, "invalid_request", `#${id} 已停用`);
  }
}

/** Only the department ids that are active now, in the order given, without repeats. */
export async function keepActiveDepartments(ids: readonly string[], db: Db = sql): Promise<string[]> {
  const active = await activeDepartmentIds(db);
  return [...new Set(ids.filter((id) => active.has(id)))];
}
