// 博主 (PRD 7.6, 8.8): the X accounts Grok Bot reads, kept on the site so the owner maintains them in one place
// (user, 2026-12-01: 直接把博主功能加在网站上). Before each run the Bot asks GET /api/intake/bloggers for the
// accounts to read: those 在读, and those 试读 until their week is up. A colleague's recommendation waits as
// 申请中 until the owner passes it, gives it a trial week, or turns it down with a reason.
import { z } from "zod";
import { sql, type Db } from "@aihot/backend/db";
import { addDays } from "@aihot/contracts/time";
import { beijingDate, DeskError } from "./common.ts";
import { keepActiveDepartments, selfPerson } from "./directory.ts";

export const BLOGGER_STATUSES = ["pending", "reading", "trial", "paused", "rejected"] as const;
export type BloggerStatus = (typeof BLOGGER_STATUSES)[number];
const TRIAL_DAYS = 7;

/** The first list, picked 2026-11-30 from 23 candidates (grok-bot-配置记录.md, section 2). */
const DEFAULT_BLOGGERS: ReadonlyArray<{ handle: string; name: string; note: string }> = [
  { handle: "shao__meng", name: "meng shao", note: "几乎每条都讲一个新工具或厂商的新做法，会写清楚怎么运作" },
  { handle: "dotey", name: "宝玉", note: "翻译、点评一线的 AI 用法，常比较不同工具的取舍" },
  { handle: "op7418", name: "歸藏", note: "实测设计、内容类 AI 工具，自己也做插件，适合市场部" },
  { handle: "gorden_sun", name: "Gorden Sun", note: "只发 AI 相关信息，个人 AI 资讯日报连续日更 3 年" },
  { handle: "simonw", name: "Simon Willison", note: "新模型、新工具都亲手测，写清楚怎么用、哪里不好用" },
  { handle: "testingcatalog", name: "TestingCatalog", note: "盯各家 AI 产品的新功能和灰度测试，传闻多，要核对" },
  { handle: "petergyang", name: "Peter Yang", note: "实用 AI 教程，常访谈大公司团队怎么用 AI" },
  { handle: "alliekmiller", name: "Allie K. Miller", note: "讲企业怎么把 AI 用进业务，写给不懂技术的管理者" },
  { handle: "khazix0918", name: "数字生命卡兹克", note: "发得少，长文质量高；用户 12-01 自己加的" },
];

export interface BloggerView {
  handle: string;
  name: string | null;
  note: string | null;
  departments: string[];
  status: BloggerStatus;
  reason: string | null;
  recommendedBy: string | null;
  trialUntil: string | null;
  createdAt: string;
  /** Over the last 30 days. */
  cards: number;
  votes: number;
  claims: number;
  lastCard: string | null;
  /** Read for a month and brought nothing in it (PRD 7.6: ask whether to stop). */
  quiet: boolean;
}

async function ensureBloggers(db: Db = sql): Promise<void> {
  const [{ count }] = await db<{ count: number }[]>`SELECT count(*)::int AS count FROM desk_bloggers`;
  if (count > 0) return;
  for (const b of DEFAULT_BLOGGERS) {
    await db`INSERT INTO desk_bloggers (handle, name, note, status, created_by) VALUES (${b.handle}, ${b.name}, ${b.note}, 'reading', 'setup') ON CONFLICT (handle) DO NOTHING`;
  }
}

/** "@Simonw", "https://x.com/simonw/status/1" or "simonw" → "simonw". */
export function handleOf(input: string): string | null {
  const text = input.trim().replace(/^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\//i, "").replace(/^@/, "").split(/[/?#\s]/)[0] ?? "";
  return /^[A-Za-z0-9_]{1,15}$/.test(text) ? text.toLowerCase() : null;
}

export async function listBloggers(now = new Date()): Promise<BloggerView[]> {
  await ensureBloggers();
  const since = addDays(beijingDate(now), -30);
  const rows = await sql<Array<Omit<BloggerView, "quiet" | "createdAt" | "recommendedBy" | "trialUntil" | "lastCard"> & { recommended_by: string | null; trial_until: string | null; created_at: Date; last_card: string | null }>>`
    SELECT b.handle, b.name, b.note, b.departments, b.status, b.reason, b.recommended_by, to_char(b.trial_until, 'YYYY-MM-DD') AS trial_until, b.created_at,
           count(c.id)::int AS cards,
           coalesce(sum((SELECT count(*) FROM desk_card_votes v WHERE v.card_id = c.id)), 0)::int AS votes,
           coalesce(sum((SELECT count(*) FROM desk_card_claims k WHERE k.card_id = c.id)), 0)::int AS claims,
           to_char(max(c.run_date), 'YYYY-MM-DD') AS last_card
    FROM desk_bloggers b
    LEFT JOIN desk_cards c ON lower(substring(c.author from '^@([A-Za-z0-9_]+)')) = b.handle AND c.run_date >= ${since}
    GROUP BY b.handle
    ORDER BY array_position(ARRAY['pending', 'reading', 'trial', 'paused', 'rejected'], b.status), count(c.id) DESC, b.created_at`;
  return rows.map((r) => ({
    handle: r.handle, name: r.name, note: r.note, departments: r.departments, status: r.status, reason: r.reason,
    recommendedBy: r.recommended_by, trialUntil: r.trial_until, createdAt: r.created_at.toISOString(),
    cards: r.cards, votes: r.votes, claims: r.claims, lastCard: r.last_card,
    quiet: r.status === "reading" && r.cards === 0 && r.created_at.getTime() < now.getTime() - 30 * 86_400_000,
  }));
}

const BloggerIn = z.object({
  handle: z.string().min(1).max(200),
  name: z.string().trim().max(60).nullish(),
  note: z.string().trim().max(200).nullish(),
  departments: z.array(z.string().max(40)).max(13).optional(),
  /** The owner adds straight to 在读 or 试读; a colleague's recommendation is 申请中. */
  status: z.enum(["reading", "trial", "pending"]).default("reading"),
});

export async function addBlogger(body: unknown, actor: string, now = new Date()): Promise<BloggerView> {
  const input = BloggerIn.parse(body);
  const handle = handleOf(input.handle);
  if (!handle) throw new DeskError(400, "invalid_request", "X 账号不对：写 @ 后面那串字母数字，或者贴主页链接");
  await ensureBloggers();
  const me = await selfPerson(actor);
  const departments = await keepActiveDepartments(input.departments ?? []);
  const trial = input.status === "trial" ? addDays(beijingDate(now), TRIAL_DAYS) : null;
  await sql`
    INSERT INTO desk_bloggers (handle, name, note, departments, status, recommended_by, trial_until, created_by)
    VALUES (${handle}, ${input.name || null}, ${input.note || null}, ${departments}, ${input.status}, ${me?.name ?? null}, ${trial}, ${actor})
    ON CONFLICT (handle) DO UPDATE SET status = excluded.status, trial_until = excluded.trial_until, reason = NULL,
      name = coalesce(excluded.name, desk_bloggers.name), note = coalesce(excluded.note, desk_bloggers.note),
      departments = CASE WHEN cardinality(excluded.departments) > 0 THEN excluded.departments ELSE desk_bloggers.departments END, updated_at = now()`;
  return (await listBloggers(now)).find((b) => b.handle === handle)!;
}

const BloggerPatch = z.object({
  status: z.enum(BLOGGER_STATUSES).optional(),
  reason: z.string().trim().max(200).nullish(),
  note: z.string().trim().max(200).nullish(),
  name: z.string().trim().max(60).nullish(),
});

/** 通过, 先试读一周, 不通过 (with a reason), 暂停 and 恢复 are all a change of status. */
export async function updateBlogger(handleInput: string, body: unknown, now = new Date()): Promise<BloggerView> {
  const patch = BloggerPatch.parse(body);
  const handle = handleOf(handleInput);
  const [row] = handle ? await sql`SELECT 1 FROM desk_bloggers WHERE handle = ${handle}` : [];
  if (!row) throw new DeskError(404, "not_found", "名单里没有这个博主");
  if (patch.status === "rejected" && !patch.reason) throw new DeskError(400, "invalid_request", "不通过要写一句原因，会告诉推荐的人");
  const trial = patch.status === "trial" ? addDays(beijingDate(now), TRIAL_DAYS) : null;
  await sql`
    UPDATE desk_bloggers SET
      status = coalesce(${patch.status ?? null}, status),
      trial_until = CASE WHEN ${patch.status ?? null}::text IS NULL THEN trial_until ELSE ${trial}::date END,
      reason = CASE WHEN ${patch.status ?? null}::text IS NULL THEN reason ELSE ${patch.reason ?? null} END,
      note = coalesce(${patch.note ?? null}, note), name = coalesce(${patch.name ?? null}, name), updated_at = now()
    WHERE handle = ${handle!}`;
  return (await listBloggers(now)).find((b) => b.handle === handle)!;
}

/** What the Bot reads this run: 在读, and 试读 whose week is not up. */
export async function readingList(now = new Date()): Promise<{ bloggers: Array<{ handle: string; name: string | null; note: string | null }> }> {
  await ensureBloggers();
  const rows = await sql<{ handle: string; name: string | null; note: string | null }[]>`
    SELECT handle, name, note FROM desk_bloggers
    WHERE status = 'reading' OR (status = 'trial' AND trial_until >= ${beijingDate(now)})
    ORDER BY created_at, handle`;
  return { bloggers: rows };
}
