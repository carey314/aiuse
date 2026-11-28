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
  assert.deepEqual((await findProblems(new Date(`${day}T09:00:00+08:00`))).filter((f) => f.key.includes(day)), []);
  const late = new Date(`${day}T09:45:00+08:00`);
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
