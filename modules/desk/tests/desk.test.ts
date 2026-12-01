// The desk's own rules: a batch pushed twice is one batch, a post is one card whatever link names it, a
// card goes into one idea, the status rules hold and history keeps up, a late model draft never replaces
// a person's, and a missing batch is told once.
import "../../../tests/setup.ts";
import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { after, before, test } from "node:test";
import { closeDb, sql } from "@aihot/backend/db";
import { stopBoss } from "@aihot/backend/jobs/queue";
import { installModules } from "@aihot/backend/modules";
import { pointModels, stub, tag } from "../../../tests/setup.ts";
import desk from "../server.ts";
import { pushCards, recentUrls } from "../backend/intake.ts";
import { postKey } from "../backend/text.ts";
import { changeStatus, collectCard, createIdea, ideaDetail, updateIdea } from "../backend/ideas.ts";
import { createPerson, updatePerson } from "../backend/directory.ts";
import { saveHumanDraft, writeDraft } from "../backend/drafts.ts";
import { checkIntake, findProblems } from "../backend/alerts.ts";
import { DeskError } from "../backend/common.ts";
import { similar } from "../backend/search.ts";
import { claim, startWork, vote } from "../backend/claims.ts";
import { cardById, type CardView } from "../backend/cards.ts";
import { buildTopics, pickMustReads } from "../backend/topics.ts";
import { addBlogger, handleOf, listBloggers, readingList, updateBlogger } from "../backend/bloggers.ts";
import { writeDigests } from "../backend/digest.ts";

installModules([desk]);
const ACTOR = "dev:tester";
/** A fresh X status id. */
const postId = () => String(randomInt(10 ** 11, 10 ** 12 - 1));

before(async () => {
  await sql`DELETE FROM desk_alerts`;
});
after(async () => {
  await stopBoss();
  await closeDb();
});

const card = (id: string, extra: Record<string, unknown> = {}) => ({
  url: `https://x.com/someone/status/${id}`,
  title: `卡片 ${id}`,
  what: "从公开帮助文档生成客服答复草稿",
  problem: "新人反复查手册",
  borrow: "先按意图分流",
  departments: ["service", "no-such-dept"],
  ...extra,
});

test("one post is one key, whatever host, handle or query its link uses", () => {
  assert.equal(postKey("https://x.com/a/status/1234567890"), "x:1234567890");
  assert.equal(postKey("https://twitter.com/b/status/1234567890?s=20"), "x:1234567890");
  assert.equal(postKey("https://mobile.x.com/i/web/status/1234567890/photo/1"), "x:1234567890");
  assert.equal(postKey("ftp://example.org/x"), null);
});

test("a batch pushed again answers the same and creates nothing; duplicates and bad cards are counted", async () => {
  const t = tag();
  const ids = [postId(), postId(), postId()];
  const n = (k: number) => ids[k - 1]!;
  const body = {
    runId: `run-${t}`,
    window: "am",
    cards: [card(n(1)), { ...card(n(1)), url: `https://twitter.com/other/status/${n(1)}` }, { title: "没有链接" }, card(n(2))],
  };
  const first = await pushCards(body);
  assert.equal(first.created, 2);
  assert.equal(first.duplicates, 1);
  assert.equal(first.rejected.length, 1);
  assert.equal(first.rejected[0]!.index, 2);

  const again = await pushCards(body);
  assert.equal(again.replayed, true);
  assert.equal(again.created, 2);
  const [{ count }] = await sql<{ count: number }[]>`SELECT count(*)::int AS count FROM desk_cards WHERE run_id = ${body.runId}`;
  assert.equal(count, 2);

  // The next batch repeats one post: it is not taken again.
  const pm = await pushCards({ runId: `run-${t}-pm`, window: "pm", cards: [card(n(2)), card(n(3))] });
  assert.equal(pm.created, 1);
  assert.equal(pm.duplicates, 1);

  const [row] = await sql<{ departments: string[]; claimed_departments: string[]; article_id: string; queued: boolean }[]>`
    SELECT c.departments, c.claimed_departments, c.article_id, a.processing_queued_at IS NOT NULL AS queued
    FROM desk_cards c JOIN articles a ON a.id = c.article_id WHERE c.post_key = ${`x:${n(1)}`}`;
  assert.deepEqual(row!.departments, ["service"], "unknown departments are dropped");
  assert.deepEqual(row!.claimed_departments, ["service", "no-such-dept"]);
  assert.equal(row!.queued, true, "the engine's processing is queued with the card");

  const recent = await recentUrls(48);
  assert.ok(recent.urls.some((u) => u.key === `x:${n(3)}`));

  await assert.rejects(pushCards({ runId: `run-${t}`, window: "pm", cards: [] }), (e: unknown) => e instanceof DeskError && e.status === 409);
  const empty = await pushCards({ runId: `run-${t}-empty`, window: "pm", cards: [] });
  assert.equal(empty.received, 0, "an empty batch is a run that found nothing");
});

test("a card goes into one idea; pressing again opens it, and appending makes it a source", async () => {
  const t = tag();
  const id = postId();
  await pushCards({ runId: `collect-${t}`, window: "am", cards: [card(id, { title: `表核镜 ${t}` })] });
  const [{ id: cardId }] = await sql<{ id: number }[]>`SELECT id::int AS id FROM desk_cards WHERE post_key = ${`x:${id}`}`;
  const first = await collectCard(cardId, {}, ACTOR);
  assert.equal(first.created, true);
  const second = await collectCard(cardId, {}, ACTOR);
  assert.deepEqual(second, { ideaId: first.ideaId, created: false });
  const detail = await ideaDetail(first.ideaId);
  assert.equal(detail.origin, "card");
  assert.equal(detail.cards.find((c) => c.id === cardId)?.relation, "origin");
  assert.equal(detail.drafts[0]?.status, "queued", "the draft is queued with the idea");
  assert.ok(detail.events.some((e) => e.kind === "created"));

  const other = await createIdea({ title: `另一个想法 ${t}` }, ACTOR);
  const id2 = postId();
  await pushCards({ runId: `collect-${t}-2`, window: "am", cards: [card(id2)] });
  const [{ id: card2 }] = await sql<{ id: number }[]>`SELECT id::int AS id FROM desk_cards WHERE post_key = ${`x:${id2}`}`;
  const appended = await collectCard(card2, { mode: "append", ideaId: other.id }, ACTOR);
  assert.deepEqual(appended, { ideaId: other.id, created: false });
  assert.equal((await ideaDetail(other.id)).cards.find((c) => c.id === card2)?.relation, "source");
});

test("status moves only along its rules, a shelved idea returns where it was, and a stale write is refused", async () => {
  const idea = await createIdea({ title: `状态 ${tag()}` }, ACTOR);
  await assert.rejects(changeStatus(idea.id, { version: idea.version, to: "done" }, ACTOR), (e: unknown) => e instanceof DeskError && e.code === "invalid_transition");
  const evaluating = await changeStatus(idea.id, { version: idea.version, to: "evaluating" }, ACTOR);
  await assert.rejects(changeStatus(idea.id, { version: idea.version, to: "doing" }, ACTOR), (e: unknown) => e instanceof DeskError && e.status === 409);
  const shelved = await changeStatus(idea.id, { version: evaluating.version, to: "shelved" }, ACTOR);
  assert.deepEqual(shelved.nextStatuses, ["evaluating"]);
  const back = await changeStatus(idea.id, { version: shelved.version, to: "evaluating" }, ACTOR);
  assert.equal(back.status, "evaluating");
  const moves = back.events.filter((e) => e.kind === "status").map((e) => `${e.data.from}>${e.data.to}`);
  assert.deepEqual(moves, ["shelved>evaluating", "evaluating>shelved", "idea>evaluating"]);
});

test("someone who left keeps their place on old ideas but is not added to new ones", async () => {
  const person = await createPerson({ name: `王工 ${tag()}`, departmentId: "service" }, ACTOR);
  const idea = await createIdea({ title: `协作 ${tag()}`, collaboratorIds: [person.id] }, ACTOR);
  await updatePerson(person.id, { active: false }, ACTOR);
  const kept = await updateIdea(idea.id, { version: idea.version, title: "改个名字", collaboratorIds: [person.id] }, ACTOR);
  assert.equal(kept.collaborators[0]?.active, false);
  await assert.rejects(createIdea({ title: "新的", collaboratorIds: [person.id] }, ACTOR), (e: unknown) => e instanceof DeskError && e.status === 400);
});

test("a model draft that arrives after a person's edit stays a candidate", async () => {
  const model = await stub(() => ({
    id: "stub", choices: [{ message: { content: JSON.stringify({ scenarios: [{ department: "客服", step: "首问", how: "先分流" }], dataToTry: "20 条工单", firstStep: "挑样本", needs: "客服组长", risks: "暂未发现明显风险" }) } }],
    usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
  }));
  process.env.DESK_DRAFT_MODEL = "deepseek-flash";
  pointModels(model.url, ["deepseek-flash"]);
  try {
    const idea = await createIdea({ title: `草稿 ${tag()}` }, ACTOR);
    const queued = idea.drafts[0]!;
    await saveHumanDraft(idea.id, { content: { scenarios: [{ department: "客服", step: "人写的", how: "人写的" }], dataToTry: "", firstStep: "", needs: "", risks: "" } }, ACTOR);
    await writeDraft(queued.id);
    const drafts = (await ideaDetail(idea.id)).drafts;
    assert.equal(drafts.find((d) => d.id === queued.id)?.status, "candidate");
    assert.equal(drafts[0]?.author, "human", "the newest version is still the person's");

    const fresh = await createIdea({ title: `草稿二 ${tag()}` }, ACTOR);
    await writeDraft(fresh.drafts[0]!.id);
    assert.equal((await ideaDetail(fresh.id)).drafts[0]?.status, "ready");
    assert.equal(model.hits(), 2);
  } finally {
    await model.close();
  }
});

test("a batch that never came is found after its due time and recorded once, without sending while the switch is off", async () => {
  const day = "2031-03-04";
  assert.deepEqual((await findProblems(new Date(`${day}T08:15:00+08:00`))).filter((f) => f.key.includes(day)), []);
  const late = new Date(`${day}T08:45:00+08:00`);
  const found = (await findProblems(late)).map((f) => f.key);
  assert.deepEqual(found, [`missing:${day}:am`]);
  process.env.DESK_ALERT_ENABLED = "false";
  assert.equal((await checkIntake(late)).sent, 0);
  await checkIntake(late);
  const rows = await sql<{ delivery: string }[]>`SELECT delivery FROM desk_alerts WHERE key = ${`missing:${day}:am`}`;
  assert.deepEqual(rows.map((r) => r.delivery), ["off"]);
});

test("the duplicate check finds an idea by its words", async () => {
  const t = tag();
  await createIdea({ title: `售后首问分流试验 ${t}`, summary: "抽 20 条历史问询核对四类分流口径" }, ACTOR);
  const found = await similar("首问分流");
  assert.ok(found.ideas.some((i) => i.title.includes(t)));
});

test("three claims with one from the card's department file it as 评估中 with the claimers on it; 确认开工 moves it on", async () => {
  const t = tag();
  const id = postId();
  await pushCards({ runId: `claim-${t}`, window: "am", cards: [card(id, { title: `答卷工坊 ${t}`, gist: "帮助文档直接起草客服答复", steps: ["拿 20 条问询试", "核对出处"], facts: ["开源"] })] });
  const [{ id: cardId }] = await sql<{ id: number }[]>`SELECT id::int AS id FROM desk_cards WHERE post_key = ${`x:${id}`}`;
  const people = await Promise.all(["甲", "乙", "丙"].map((n) => createPerson({ name: `${n}${t}`, departmentId: "rnd" }, ACTOR)));

  assert.deepEqual(await vote(cardId, ACTOR), { id: cardId, voted: true, votes: 1 });
  assert.equal((await vote(cardId, ACTOR)).votes, 1, "one vote per account");
  assert.deepEqual(await vote(cardId, ACTOR, true), { id: cardId, voted: false, votes: 0 });

  await claim(cardId, { personId: people[0]!.id, department: "rnd", step: "缺陷单", line: "先试一周" }, ACTOR, "测试");
  const second = await claim(cardId, { personId: people[1]!.id, department: "rnd", step: "周会", line: "拿 10 条试" }, ACTOR, "测试");
  assert.equal(second.reached, false);
  await assert.rejects(startWork(cardId, ACTOR), (e: unknown) => e instanceof DeskError && e.code === "not_reached");
  const third = await claim(cardId, { personId: people[2]!.id, department: "rnd", step: "巡检", line: "试字段" }, ACTOR, "测试");
  assert.equal(third.reached, false, "three claims but none from 客服, the card's department");
  const fourth = await claim(cardId, { department: "service", step: "售后首问", line: "抽 20 条问询" }, ACTOR, "测试");
  assert.equal(fourth.reached, true);
  assert.equal(fourth.claims.length, 4);
  const filed = await ideaDetail(fourth.ideaId!);
  assert.equal(filed.status, "evaluating");
  assert.deepEqual(new Set(filed.collaborators.map((c) => c.id)), new Set(people.map((p) => p.id)));

  const again = await claim(cardId, { personId: people[0]!.id, department: "rnd", step: "缺陷单", line: "改一句" }, ACTOR, "测试");
  assert.equal(again.claims.length, 4, "the same person claiming again rewrites their claim");

  const started = await startWork(cardId, ACTOR);
  assert.equal(started.ideaId, fourth.ideaId);
  assert.equal((await ideaDetail(started.ideaId)).status, "doing");
  const view = await cardById(cardId, ACTOR);
  assert.equal(view.reached, true);
  assert.equal(view.collected?.ideaId, started.ideaId);
  assert.deepEqual(view.digest, { gist: "帮助文档直接起草客服答复", facts: ["开源"], before: null, after: null, steps: ["拿 20 条问询试", "核对出处"], caution: null });

  // A garnish written wrong never costs the card: a bad count is dropped, a long line cut short.
  const odd = postId();
  const res = await pushCards({ runId: `odd-${t}`, window: "am", cards: [card(odd, { likes: "1.2万", gist: "长".repeat(200), steps: ["试一下", 3], alsoPosts: [{ url: "坏链接" }, { url: "https://x.com/b/status/1234567890" }] })] });
  assert.equal(res.created, 1);
  const [stored] = await sql<{ likes: number | null; digest: { gist: string; steps: string[] }; also: unknown[] }[]>`SELECT likes, digest, also FROM desk_cards WHERE post_key = ${`x:${odd}`}`;
  assert.equal(stored!.likes, null);
  assert.equal(stored!.digest.gist.length <= 80, true);
  assert.deepEqual(stored!.digest.steps, ["试一下"]);
  assert.equal(stored!.also.length, 1);
});

test("one event is one topic whoever posted it; 今天必看 is three, spread across bloggers, with pins and drops kept", () => {
  let n = 0;
  const fake = (extra: Partial<CardView>): CardView => ({
    id: ++n, slot: "am", runDate: "2031-05-06", url: `https://x.com/a/status/${n}`, quotedUrl: null, author: "@a A", publishedAt: null,
    receivedAt: `2031-05-06T0${n % 10}:00:00Z`, title: `卡 ${n}`, summary: null, what: "是什么", problem: null, borrow: "先试一周", category: null,
    score: 60, storyId: null, state: "selected", departments: [{ id: "service", name: "客服", note: null }], departmentsReviewed: true, dismissed: false,
    collected: null, related: [], reason: null, voices: 1, postText: null, votes: 0, voted: false, claims: [], reached: false, digest: null,
    likes: null, views: null, also: [], pick: null, ...extra,
  });
  const yesterday = fake({ storyId: 7, author: "@c C", runDate: "2031-05-05", votes: 1 });
  const topics = buildTopics([fake({ storyId: 7, author: "@a A", score: 70 }), fake({ storyId: 7, author: "@b B", votes: 2 })], [yesterday], new Map());
  assert.equal(topics.length, 1);
  assert.equal(topics[0]!.voices, 3, "three people posted it, one of them yesterday");
  assert.equal(topics[0]!.votes, 3);
  assert.equal(topics[0]!.today, 2);
  assert.equal(topics[0]!.lead.score, 70, "the best of today's cards leads");

  const batch = buildTopics([
    fake({ author: "@hot Hot", likes: 20000, departments: [{ id: "marketing", name: "市场", note: null }] }),
    fake({ author: "@hot Hot", likes: 15000, departments: [{ id: "marketing", name: "市场", note: null }] }),
    fake({ author: "@s S", score: 80 }),
    fake({ author: "@x X", departments: [] }),
    fake({ author: "@y Y", related: [{ ideaId: 1, title: "售后首问分流", status: "doing", score: 0.5, collaborators: [] }] }),
    fake({ author: "@z Z", score: 90, pick: "drop" }),
    fake({ author: "@w W", score: 10, pick: "pin" }),
    fake({ author: "@v V", score: 50, departments: [{ id: "rnd", name: "研发", note: null }] }),
  ], [], new Map());
  const picked = pickMustReads(batch).filter((tp) => tp.must).map((tp) => [tp.lead.author, tp.must!.reason]);
  assert.deepEqual(picked, [["@w W", "你置顶的"], ["@y Y", "接上「售后首问分流」"], ["@hot Hot", "2 万人点赞"]]);
  // 客服 already has two (@w, @y), so @s is passed over though it outscores @hot; @hot's second card waits.
  assert.equal(pickMustReads(batch).filter((tp) => tp.lead.author === "@hot Hot" && tp.must).length, 1);
});

test("the blogger list: links and @ names are one account, the Bot reads 在读 and an unexpired 试读, 不通过 needs a reason", async () => {
  assert.equal(handleOf("https://x.com/SimonW/status/123"), "simonw");
  assert.equal(handleOf("@dotey"), "dotey");
  assert.equal(handleOf("不是账号"), null);
  const t = tag().replace(/[^A-Za-z0-9]/g, "").slice(-8);
  const now = new Date("2031-06-01T08:00:00+08:00");
  await addBlogger({ handle: `@read${t}`, note: "测试在读" }, ACTOR, now);
  await addBlogger({ handle: `https://x.com/try${t}`, status: "trial" }, ACTOR, now);
  await addBlogger({ handle: `ask${t}`, status: "pending" }, ACTOR, now);
  const reading = (await readingList(now)).bloggers.map((b) => b.handle);
  assert.ok(reading.includes(`read${t}`) && reading.includes(`try${t}`) && !reading.includes(`ask${t}`));
  assert.ok(!(await readingList(new Date("2031-06-09T08:00:00+08:00"))).bloggers.some((b) => b.handle === `try${t}`), "the trial week is up");
  await assert.rejects(updateBlogger(`ask${t}`, { status: "rejected" }, now), (e: unknown) => e instanceof DeskError && e.status === 400);
  await updateBlogger(`ask${t}`, { status: "rejected", reason: "和已有的重复" }, now);
  const asked = (await listBloggers(now)).find((b) => b.handle === `ask${t}`);
  assert.equal(asked?.status, "rejected");
  assert.equal(asked?.reason, "和已有的重复");
  await assert.rejects(addBlogger({ handle: "坏 账号" }, ACTOR, now), (e: unknown) => e instanceof DeskError && e.status === 400);
});

test("a card that came without the short take gets one written from the Bot's three parts; one that came with it is left alone", async () => {
  const t = tag();
  const [bare, empty, given] = [postId(), postId(), postId()];
  const take = { gist: "帮助文档直接起草客服答复", facts: ["开源", "免费"], before: "新人反复翻手册", after: "先看草稿再改", steps: ["拿 20 条问询试", "核对出处"], caution: null };
  const model = await stub((_hit, req) => ({
    id: "stub",
    choices: [{ message: { content: JSON.stringify(req.body.includes(`没话说 ${t}`) ? { gist: null, facts: [], before: null, after: null, steps: [], caution: null } : take) } }],
    usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
  }));
  process.env.DESK_DIGEST_MODEL = "deepseek-flash";
  pointModels(model.url, ["deepseek-flash"]);
  try {
    await pushCards({ runId: `digest-${t}`, window: "pm", cards: [card(bare), card(empty, { title: `没话说 ${t}` }), card(given, { gist: "Bot 自己写的", steps: ["Bot 的一步"] })] });
    const digestOf = async (id: string) => (await sql<{ digest: unknown; attempts: number }[]>`SELECT digest, digest_attempts AS attempts FROM desk_cards WHERE post_key = ${`x:${id}`}`)[0]!;
    await writeDigests(500);
    assert.deepEqual((await digestOf(bare)).digest, take);
    assert.deepEqual((await digestOf(given)).digest, { gist: "Bot 自己写的", facts: [], before: null, after: null, steps: ["Bot 的一步"], caution: null });
    assert.deepEqual(await digestOf(empty), { digest: null, attempts: 3 }, "an empty answer is not asked for again");
    const hits = model.hits();
    assert.equal((await writeDigests(500)).written, 0);
    assert.equal(model.hits(), hits, "nothing left to write");
  } finally {
    await model.close();
  }
});
