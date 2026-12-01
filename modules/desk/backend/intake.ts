// Grok Bot's pushes (POST /api/intake/cards). A batch is one run of one slot (am / pm). Each card becomes
// an engine article through upsertMaterial, the same identity and timeline rules as every entrance, so
// prefilter, scoring, writing and grouping run as usual; the card keeps what the Bot wrote about it.
// The whole push is one transaction: card, material and processing job commit together or not at all.
// The same body pushed again under the same runId answers what it answered the first time.
import { createHash } from "node:crypto";
import { z } from "zod";
import { sql, type Db } from "@aihot/backend/db";
import { upsertMaterial } from "@aihot/backend/content/materials";
import { queueProcessing } from "@aihot/backend/jobs/content";
import { readPublicationDate } from "@aihot/backend/sources/dates";
import { beijingDate, clip, DeskError, SLOTS, type Slot } from "./common.ts";
import { keepActiveDepartments } from "./directory.ts";
import { postKey } from "./text.ts";

export const SOURCE_ID = "grok-bot";
export const MAX_CARDS = 30;

const Body = z.object({
  runId: z.string().regex(/^[A-Za-z0-9._:-]{1,80}$/, "runId 只能用字母、数字和 . _ : -，最长 80"),
  window: z.enum(SLOTS as [Slot, ...Slot[]]),
  cards: z.array(z.unknown()).max(MAX_CARDS, `一次最多 ${MAX_CARDS} 张`),
});

const short = (max: number) => z.string().nullish().catch(null).transform((v) => clip(v?.trim() || null, max));
const shortList = (max: number, n: number) => z.array(z.unknown()).nullish().catch(null)
  .transform((v) => (v ?? []).filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => clip(x.trim(), max)!).slice(0, n));
const count = z.number().int().nonnegative().nullish().catch(null);
const AlsoPost = z.object({ url: z.string().min(8).max(2000), author: z.string().max(200).nullish(), postText: z.string().nullish() });

// The short take the desk shows first (PRD 8.2, picked 2026-12-01): one line, a few facts, before and after,
// up to three steps to try, one caution. The long what/problem/borrow stay behind 看 Grok 原话.
// These come with the card but never cost it: a wrong one is left out, a long one is cut short. A card that
// comes without them gets them written by the site (digest.ts), read through the same fields.
export const DigestFields = z.object({
  gist: short(80),
  facts: shortList(24, 5),
  before: short(120),
  after: short(120),
  steps: shortList(80, 3),
  caution: short(120),
});

const Card = z.object({
  url: z.string().min(8).max(2000),
  title: z.string().trim().min(1).max(300),
  author: z.string().max(200).nullish(),
  publishedAt: z.string().max(40).nullish(),
  what: z.string().max(1000).nullish(),
  problem: z.string().max(1000).nullish(),
  borrow: z.string().max(1000).nullish(),
  departments: z.array(z.string().max(40)).max(13).nullish(),
  quotedUrl: z.string().max(2000).nullish(),
  postText: z.string().max(8000).nullish(),
  ...DigestFields.shape,
  likes: count,
  views: count,
  // Other people's posts about the same thing, seen in the same run (PRD 6.4, topics since 2026-12-01).
  alsoPosts: z.array(z.unknown()).nullish().catch(null).transform((list) => (list ?? []).flatMap((item) => {
    const post = AlsoPost.safeParse(item);
    return post.success ? [post.data] : [];
  }).slice(0, 6)),
});

/** The short take as stored, or null when the Bot wrote none of it. */
export function digestOf(c: z.infer<typeof DigestFields>) {
  const digest = { gist: c.gist, facts: c.facts, before: c.before, after: c.after, steps: c.steps, caution: c.caution };
  return digest.gist || digest.facts.length || digest.before || digest.after || digest.steps.length || digest.caution ? digest : null;
}

export interface PushResult {
  ok: true;
  runId: string;
  window: Slot;
  received: number;
  created: number;
  duplicates: number;
  rejected: Array<{ index: number; reason: string }>;
  replayed?: true;
}

/** The registered source of the Bot's cards: an editorial source, so they are judged like any report. */
export async function ensureSource(db: Db): Promise<void> {
  await db`
    INSERT INTO sources (id, name, kind, config, tier, participation_mode, interval_minutes, enabled, health, tags)
    VALUES (${SOURCE_ID}, 'Grok Bot 精选', 'external', '{}'::jsonb, 'T2', 'editorial', 1440, true, 'ok', ${["desk:intake"]})
    ON CONFLICT (id) DO NOTHING`;
  const [source] = await db<{ enabled: boolean }[]>`SELECT enabled FROM sources WHERE id = ${SOURCE_ID}`;
  if (!source?.enabled) throw new DeskError(409, "source_paused", "推送信源在后台暂停了");
}

/** What the analysis reads: the Bot's notes first, then the post itself. */
function bodyOf(c: z.infer<typeof Card>): string {
  const parts = [
    c.what && `是什么：${c.what.trim()}`,
    c.problem && `解决什么问题：${c.problem.trim()}`,
    c.borrow && `可借的做法：${c.borrow.trim()}`,
    c.postText && `原帖：\n${c.postText.trim()}`,
    c.quotedUrl && `引用的帖子：${c.quotedUrl.trim()}`,
  ];
  return parts.filter(Boolean).join("\n\n");
}

const hashOf = (body: unknown) => createHash("sha256").update(JSON.stringify(body)).digest("hex").slice(0, 32);

export async function pushCards(raw: unknown, now = new Date()): Promise<PushResult> {
  const parsed = Body.safeParse(raw);
  if (!parsed.success) throw new DeskError(400, "invalid_request", parsed.error.issues.map((i) => `${i.path.join(".") || "请求"}: ${i.message}`).join("; ").slice(0, 300));
  const { runId, window, cards } = parsed.data;
  const hash = hashOf(raw);

  return sql.begin(async (tx) => {
    await ensureSource(tx);
    await tx`
      INSERT INTO desk_runs (run_id, slot, run_date, first_at, last_at)
      VALUES (${runId}, ${window}, ${beijingDate(now)}, ${now}, ${now})
      ON CONFLICT (run_id) DO NOTHING`;
    const [run] = await tx<{ slot: Slot; results: Record<string, PushResult> }[]>`SELECT slot, results FROM desk_runs WHERE run_id = ${runId} FOR UPDATE`;
    if (run!.slot !== window) throw new DeskError(409, "conflict", `runId ${runId} 已经是 ${run!.slot} 批`);
    const earlier = run!.results[hash];
    if (earlier) return { ...earlier, replayed: true as const };

    const [{ run_date: runDate }] = await tx<{ run_date: string }[]>`SELECT to_char(run_date, 'YYYY-MM-DD') AS run_date FROM desk_runs WHERE run_id = ${runId}`;
    const result: PushResult = { ok: true, runId, window, received: cards.length, created: 0, duplicates: 0, rejected: [] };
    const seen = new Set<string>();
    for (const [index, item] of cards.entries()) {
      const card = Card.safeParse(item);
      if (!card.success) {
        result.rejected.push({ index, reason: card.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ").slice(0, 200) });
        continue;
      }
      const c = card.data;
      const key = postKey(c.url);
      if (!key) {
        result.rejected.push({ index, reason: "url 不是 http(s) 地址" });
        continue;
      }
      if (seen.has(key)) {
        result.duplicates++;
        continue;
      }
      seen.add(key);
      const [existing] = await tx`SELECT 1 FROM desk_cards WHERE post_key = ${key}`;
      if (existing) {
        result.duplicates++;
        continue;
      }
      const publication = readPublicationDate(c.publishedAt ?? null, "+08:00");
      const body = bodyOf(c);
      const material = await upsertMaterial({
        sourceId: SOURCE_ID,
        url: c.url.trim(),
        title: c.title,
        author: clip(c.author, 200),
        ...publication,
        excerpt: clip(c.what, 1000),
        bodyText: body || null,
        bodyStatus: body ? "ok" : undefined,
        raw: { desk: { runId, window } },
        via: "desk",
        discoveredAt: now,
      }, tx);
      const departments = await keepActiveDepartments(c.departments ?? [], tx);
      await tx`
        INSERT INTO desk_cards (post_key, run_id, slot, run_date, article_id, url, title, author, published_at, what, problem, borrow,
          post_text, quoted_url, claimed_departments, departments, digest, likes, views, also, received_at, updated_at)
        VALUES (${key}, ${runId}, ${window}, ${runDate}, ${material.articleId}, ${c.url.trim()}, ${c.title}, ${clip(c.author, 200)},
          ${publication.publishedAt}, ${clip(c.what, 1000)}, ${clip(c.problem, 1000)}, ${clip(c.borrow, 1000)}, ${c.postText?.trim() || null},
          ${clip(c.quotedUrl, 2000)}, ${(c.departments ?? []).map((d) => d.slice(0, 40))}, ${departments}, ${digestOf(c) ? tx.json(digestOf(c) as never) : null}, ${c.likes ?? null}, ${c.views ?? null},
          ${tx.json(c.alsoPosts.filter((p) => postKey(p.url)).map((p) => ({ url: p.url.trim(), author: clip(p.author, 200), postText: p.postText?.trim().slice(0, 2000) || null })) as never)}, ${now}, ${now})`;
      if (material.processingNeeded) await queueProcessing(material.articleId, { db: tx });
      result.created++;
    }
    await tx`
      UPDATE desk_runs SET
        received = received + ${result.received}, created = created + ${result.created},
        duplicates = duplicates + ${result.duplicates}, rejected = rejected + ${result.rejected.length},
        pushes = pushes + 1, last_at = ${now},
        results = results || ${tx.json({ [hash]: result } as never)}
      WHERE run_id = ${runId}`;
    return result;
  });
}

/** The posts received in the last `hours`, for the Bot to skip before it writes cards again. */
export async function recentUrls(hours: number): Promise<{ hours: number; urls: Array<{ url: string; key: string; receivedAt: string }> }> {
  const h = Math.min(168, Math.max(1, Math.floor(hours) || 48));
  const rows = await sql<{ url: string; key: string; received_at: Date }[]>`
    SELECT url, post_key AS key, received_at FROM desk_cards
    WHERE received_at > now() - make_interval(hours => ${h}) ORDER BY received_at DESC LIMIT 2000`;
  return { hours: h, urls: rows.map((r) => ({ url: r.url, key: r.key, receivedAt: r.received_at.toISOString() })) };
}
