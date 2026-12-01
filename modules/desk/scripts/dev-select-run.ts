// 只在本机用：把某一批推进来的卡片当作「引擎已经选上」，好在今日页上看效果。
// 本机没填模型密钥、没开 worker 时，推进来的卡片会一直停在「处理中」；真部署时由引擎打分决定上不上，不用这个脚本。
// 和 seed-demo.ts 一样直接写 publications，所以只认本机的 aiuse 数据库。推荐度统一记 60，表示「没经过引擎」。
//   node --env-file=.env modules/desk/scripts/dev-select-run.ts <runId>
import { sql, closeDb } from "@aihot/backend/db";
import { stopBoss } from "@aihot/backend/jobs/queue";
import { installModules } from "@aihot/backend/modules";
import desk from "../server.ts";
import { matchNewCards } from "../backend/match.ts";

const runId = process.argv[2];
if (!runId) {
  console.error("用法：node --env-file=.env modules/desk/scripts/dev-select-run.ts <runId>");
  process.exit(2);
}
// 服务器上的库也叫 aiuse、也在 127.0.0.1，所以还要看网站地址：不是 localhost 就是线上，一律不动。
const url = new URL(process.env.DATABASE_URL ?? "");
const site = new URL(process.env.SITE_URL ?? "http://invalid");
if (!["127.0.0.1", "localhost"].includes(url.hostname) || url.pathname !== "/aiuse" || !["127.0.0.1", "localhost"].includes(site.hostname)) {
  throw new Error(`只改本机 aiuse 数据库（现在是 ${url.host}${url.pathname}，网站 ${site.host}）`);
}
installModules([desk]);

const DEV_SCORE = 60;
const cards = await sql<{ article_id: string; received_at: Date; url: string; title: string; what: string | null }[]>`
  SELECT article_id, received_at, url, title, what FROM desk_cards WHERE run_id = ${runId}`;
for (const c of cards) {
  await sql`UPDATE articles SET processing_state = 'analyzed' WHERE id = ${c.article_id} AND processing_state = 'new'`;
  await sql`
    INSERT INTO publications (article_id, title, summary, reason, category, score, source_id, channel, url, discovered_at, timeline_at, sort_at, eligible, selected, visibility, visible_after, selected_ready_at)
    VALUES (${c.article_id}, ${c.title}, ${c.what ?? ""}, ${"本机手动放行，没经过引擎打分"}, ${"tip"}, ${DEV_SCORE}, 'grok-bot', 'x', ${c.url},
      ${c.received_at}, ${c.received_at}, ${c.received_at}, true, true, 'public', now() - interval '1 minute', now() - interval '1 minute')
    ON CONFLICT (article_id) DO NOTHING`;
}
const matched = await matchNewCards();
console.log(JSON.stringify({ runId, cards: cards.length, matched }));
await stopBoss();
await closeDb();
