// 今日 (PRD 8.2): pick in the middle, read on the right. The middle lists the batch: cards one claimer short
// first, then the rest by score, each with its title and one line of state. The right shows the picked card:
// the post as written on the left, then what Grok made of it, where it could go, and who has claimed it. The
// middle folds to a strip of initials, and 展开 folds both columns to read one card at full width.
import { useEffect, useState } from "react";
import { useLocation, useRouteLoaderData, type MetaArgs } from "react-router";
import { addDays, beijingDate, monthDay, monthDayEn, beijingWeekday, weekdayEn } from "@aihot/contracts/time";
import { readRaw, writeRaw } from "@aihot/web/lib/browser-storage";
import { Link } from "@aihot/web/lib/link";
import { localeOf, translator, useT } from "@aihot/web/lib/i18n";
import { titled } from "@aihot/web/lib/seo";
import { GRAY_HEADERS } from "@aihot/web/lib/admin.server";
import { clock, useDeskCommand, useToast } from "./client.tsx";
import { useShell, visibleTopic, type DeskData } from "./layout.tsx";
import {
  IconBranch, IconCheck, IconChevronLeft, IconChevronRight, IconChevronDown, IconChevronUp, IconChevronsLeft, IconChevronsRight,
  IconClock, IconExpand, IconEyeOff, IconFile, IconOut, IconPlus, IconQuote, IconShrink, IconThumb, IconX,
} from "./icons.tsx";
import { STATUS_LABEL, type CardView, type Slot, type TopicView } from "./types.ts";

export function meta({ location }: MetaArgs) {
  const t = translator(localeOf(location.pathname));
  return [{ title: t(titled("今日"), titled("Today")) }, { name: "robots", content: "noindex, nofollow" }];
}

export function headers() {
  return GRAY_HEADERS;
}

const MID_KEY = "aiuse.desk.mid";
/** One colour per department, the same everywhere on the desk. */
const DEPT_COLOR: Record<string, string> = {
  service: "orange", ops: "teal", delivery: "sand", rnd: "green", product: "lime", sales: "rose", marketing: "pink", presales: "blue",
  exec: "slate", finance: "mauve", hr: "peach", admin: "wheat", purchasing: "coral",
};
export const deptColor = (id: string) => DEPT_COLOR[id] ?? "slate";
const AVATAR_COLORS = ["orange", "teal", "green", "blue", "rose", "wheat", "slate", "coral"];

/** "@build Grok Build" → handle and name. */
function who(author: string | null): { handle: string | null; name: string } {
  const m = /^@(\S+)\s*(.*)$/.exec(author?.trim() ?? "");
  return m ? { handle: m[1]!, name: m[2] || m[1]! } : { handle: null, name: author ?? "" };
}

export default function Today() {
  const t = useT();
  const { today, meta } = useRouteLoaderData("desk-layout") as DeskData;
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const dept = params.get("dept");
  const shell = useShell();
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [showRest, setShowRest] = useState(false);
  const [mid, setMid] = useState(true);
  const [focus, setFocus] = useState<{ left: boolean } | null>(null);
  useEffect(() => { if (readRaw(MID_KEY) === "closed") setMid(false); }, []);
  const toggleMid = () => setMid((m) => { writeRaw(MID_KEY, m ? "closed" : "open"); return !m; });

  const slots = today.slots;
  const has = (s: Slot) => slots.find((x) => x.slot === s)?.topics.some(visibleTopic) ?? false;
  const [batch, setBatch] = useState<Slot>(has("pm") ? "pm" : "am");
  const slot = slots.find((s) => s.slot === batch);
  const all = (slot?.topics ?? []).filter((tp) => visibleTopic(tp) && !hidden.has(tp.key));
  const inDept = dept === "unassigned" ? all.filter((tp) => !tp.departments.length)
    : dept ? all.filter((tp) => tp.departments.some((d) => d.id === dept)) : all;
  const must = inDept.filter((tp) => tp.must);
  const rest = inDept.filter((tp) => !tp.must);
  const [picked, setPicked] = useState<string | null>(null);
  const ordered = [...must, ...(showRest || rest.some((tp) => tp.key === picked) || !must.length ? rest : [])];
  const topic = ordered.find((tp) => tp.key === picked) ?? ordered[0] ?? null;
  const at = topic ? ordered.indexOf(topic) : -1;

  const step = (n: number) => { const next = ordered[at + n]; if (next) setPicked(next.key); };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest("input, textarea, select")) return;
      if (e.key === "j") step(1);
      if (e.key === "k") step(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const toggleFocus = () => {
    if (focus) { shell.setLeft(focus.left, false); setFocus(null); }
    else { setFocus({ left: shell.left }); shell.setLeft(false, false); }
  };
  const w = meta.windows;
  const other: Slot = batch === "am" ? "pm" : "am";
  const isToday = today.date === beijingDate(new Date());
  const dayLink = (d: string) => { const p = new URLSearchParams(params); p.set("date", d); return `/desk?${p.toString()}`; };
  const processing = slot?.counts.processing ?? 0;
  const title = (tp: TopicView) => tp.lead.title.split(/[：:]/)[0]!.slice(0, 22);

  // 认领 is hidden for now (user, 2026-12-02); the line says why it is worth a look.
  const lineOf = (tp: TopicView) => tp.must ? t(tp.must.reason, tp.must.reason)
    : tp.departments.length ? t(`${tp.departments.slice(0, 3).map((d) => d.name).join("、")}用得上`, tp.departments.slice(0, 3).map((d) => d.name).join(", "))
    : t("待归类", "Unassigned");
  const row = (tp: TopicView) => (
    <button key={tp.key} type="button" className={`dk-li${tp.key === topic?.key ? " is-sel" : ""}${tp.must ? " is-must" : ""}`} onClick={() => setPicked(tp.key)} aria-current={tp.key === topic?.key ? "true" : undefined}>
      <span className="dk-li-t">{tp.lead.title}</span>
      <span className="dk-li-s">
        <span className="dk-li-state">{lineOf(tp)}</span>
        {tp.voices > 1 && <span>{t(`${tp.voices} 位在聊`, `${tp.voices} posting`)}</span>}
        <span className="dk-li-v"><IconThumb size={13} />{tp.votes}</span>
      </span>
    </button>
  );

  return (
    <div className={`dk-today${mid && !focus ? "" : " is-mid-closed"}${focus ? " is-focus" : ""}`}>
      <section className="dk-col dk-list" aria-label={t("这一批", "This batch")}>
        <div className="dk-list-full">
          <div className="dk-list-head">
            <div className="dk-row">
              <h1>{t("今日", "Today")}</h1>
              <span className="dk-grow" />
              <Link to={dayLink(addDays(today.date, -1))} className="dk-icon-btn" aria-label={t("前一天", "Day before")}><IconChevronLeft size={16} /></Link>
              <span className="dk-date">{t(`${monthDay(today.date)} ${beijingWeekday(today.date)}`, `${monthDayEn(today.date)} ${weekdayEn(today.date)}`)}</span>
              {isToday ? <span className="dk-icon-btn is-off" aria-hidden="true"><IconChevronRight size={16} /></span>
                : <Link to={dayLink(addDays(today.date, 1))} className="dk-icon-btn" aria-label={t("后一天", "Day after")}><IconChevronRight size={16} /></Link>}
              <button type="button" className="dk-icon-btn" onClick={toggleMid} aria-label={t("收起中栏", "Fold the list")} title={t("收起中栏", "Fold the list")}><IconChevronsLeft size={16} /></button>
            </div>
            <div className="dk-seg" role="tablist">
              {(["am", "pm"] as const).map((s) => {
                const n = slots.find((x) => x.slot === s)?.topics.filter(visibleTopic).length ?? 0;
                return (
                  <button key={s} type="button" role="tab" aria-selected={batch === s} onClick={() => { setBatch(s); setPicked(null); setShowRest(false); }}>
                    {t(w[s].label, s === "am" ? "Morning" : "Afternoon")}{n > 0 && <small>{n}</small>}
                  </button>
                );
              })}
            </div>
            <p className="dk-bline">
              {slot?.run ? t(`${w[batch].label} ${clock(slot.run.firstAt)} 到了 ${slot.run.received} 张，新收 ${slot.run.created} 张`, `In at ${clock(slot.run.firstAt)}: ${slot.run.received} cards, ${slot.run.created} new`)
                : t(`${w[batch].label} ${w[batch].at} 开跑，还没到`, `Runs at ${w[batch].at}; not in yet`)}
              {processing > 0 && <> · {t(`${processing} 张在打分`, `${processing} being scored`)}</>}
            </p>
          </div>
          <div className="dk-list-scroll">
            {!ordered.length ? (
              <div className="dk-empty">
                <IconClock size={24} />
                <b>{dept ? t("这个部门这批没有", "Nothing for this department") : processing ? t("卡片到了，正在打分", "Cards are in and being scored") : slot?.run ? t("这批都看过了", "All seen") : t("这批还没到", "Not in yet")}</b>
                {dept && <Link to={`/desk${today.date && !isToday ? `?date=${today.date}` : ""}`} className="dk-btn is-sm">{t("看全部", "Show all")}</Link>}
              </div>
            ) : (
              <>
                {must.length > 0 && <div className="dk-gh is-must"><span>{t("今天必看", "Today's must-reads")}</span><span>{must.length}</span></div>}
                {must.map(row)}
                {rest.length > 0 && (must.length ? (
                  <button type="button" className="dk-gh dk-gh-btn" aria-expanded={showRest} onClick={() => setShowRest((s) => !s)}>
                    <span>{t(`其余 ${rest.length} 个话题`, `${rest.length} more topics`)}</span>{showRest ? <IconChevronUp size={16} /> : <IconChevronDown size={16} />}
                  </button>
                ) : <div className="dk-gh"><span>{t("这一批", "This batch")}</span><span>{rest.length}</span></div>)}
                {(showRest || !must.length) && rest.map(row)}
              </>
            )}
          </div>
          <p className="dk-list-foot"><IconClock size={16} />{t(`${w[other].label} ${w[other].at} 开跑`, `${other === "am" ? "Morning" : "Afternoon"} batch at ${w[other].at}`)}</p>
        </div>
        <div className="dk-list-mini">
          <button type="button" className="dk-icon-btn" onClick={() => { if (focus) toggleFocus(); if (!mid) toggleMid(); }} aria-label={t("展开中栏", "Open the list")}><IconChevronsRight size={16} /></button>
          <span className="dk-mini-title">{t("今日", "Today")}</span>
          {ordered.map((tp) => (
            <button key={tp.key} type="button" className={`dk-mini-i${tp.key === topic?.key ? " is-sel" : ""}`} onClick={() => setPicked(tp.key)} title={tp.lead.title}>{title(tp).slice(0, 1)}</button>
          ))}
        </div>
      </section>

      <section className="dk-col dk-stage" aria-label={t("选中的卡片", "The picked card")}>
        {topic ? (
          <Detail key={topic.key} topic={topic} focus={!!focus} onFocus={toggleFocus} position={{ at, of: ordered.length }} onStep={step}
            onHide={(k) => setHidden((h) => new Set(h).add(k))} onUnhide={(k) => setHidden((h) => { const n = new Set(h); n.delete(k); return n; })} />
        ) : (
          <div className="dk-empty is-big"><IconFile size={28} /><b>{t("这里没有卡片可看", "No card to read")}</b><span>{t("换一批、换个部门，或者换一天。", "Try the other batch, another department or another day.")}</span></div>
        )}
      </section>
    </div>
  );
}

function Detail({ topic, focus, onFocus, position, onStep, onHide, onUnhide }: {
  topic: TopicView; focus: boolean; onFocus: () => void; position: { at: number; of: number }; onStep: (n: number) => void;
  onHide: (key: string) => void; onUnhide: (key: string) => void;
}) {
  const t = useT();
  const card = topic.lead;
  const [others, setOthers] = useState(false);
  const { run, pending } = useDeskCommand();
  const toast = useToast();
  const busy = pending !== null;
  const author = who(card.author);
  const [showAll, setShowAll] = useState(false);
  const related = card.related[0];

  const vote = () => run("POST", `/api/desk/cards/${card.id}/vote`, { undo: topic.voted }, { key: `vote-${card.id}` });
  const pick = (to: "pin" | "drop" | null) => run("POST", `/api/desk/cards/${card.id}/pick`, { pick: to }, { key: `pick-${card.id}` });
  const dismiss = async () => {
    onHide(topic.key);
    const res = await run("POST", `/api/desk/cards/${card.id}/dismiss`, {}, { key: `dismiss-${card.id}`, revalidate: false });
    if (!res) return onUnhide(topic.key);
    toast({
      text: t(`「${card.title.slice(0, 14)}」先不看了`, `Set aside “${card.title.slice(0, 20)}”`),
      undo: async () => { onUnhide(topic.key); await run("POST", `/api/desk/cards/${card.id}/dismiss`, { undo: true }, { key: `undo-${card.id}` }); },
    });
  };
  const morePosts: Array<{ key: string; author: string | null; text: string | null; url: string; at: string | null; earlier: boolean }> = [
    ...topic.posts.slice(1).map((c) => ({ key: `c${c.id}`, author: c.author, text: c.postText, url: c.url, at: c.publishedAt ?? c.receivedAt, earlier: c.runDate < card.runDate })),
    ...topic.posts.flatMap((c) => c.also.map((a) => ({ key: a.url, author: a.author, text: a.postText, url: a.url, at: null, earlier: c.runDate < card.runDate }))),
  ];
  const earlierPeople = topic.voices - new Set([card.author, ...topic.posts.filter((c) => c.runDate === card.runDate).flatMap((c) => [c.author, ...c.also.map((a) => a.author)])]).size;
  const collect = async (ideaId?: number) => {
    const res = await run<{ created: boolean }>("POST", `/api/desk/cards/${card.id}/collect`, ideaId ? { mode: "append", ideaId } : {}, { key: `collect-${card.id}` });
    if (res) toast({ text: ideaId ? t("已追加为这条想法的来源", "Added as a source of that idea") : res.created ? t("收进想法库了，落地草稿在写", "In the library; the draft is being written") : t("已经在想法库里了", "Already in the library") });
  };

  const status = <span className="dk-tag"><IconThumb size={13} />{t(`${topic.votes} 人点赞`, `${topic.votes} likes`)}</span>;

  return (
    <div className="dk-detail">
      <div className="dk-dhead">
        <div className="dk-dhead-main">
          <h2>{card.title}</h2>
          <div className="dk-meta">
            {topic.must && <span className="dk-tag is-must">{t(`今天必看 · ${topic.must.reason}`, `Must-read · ${topic.must.reason}`)}</span>}
            {status}
            {topic.voices > 1 && <span>{t(`${topic.voices} 位博主在聊`, `${topic.voices} people posting`)}{earlierPeople > 0 ? t(`（之前已有 ${earlierPeople} 位）`, ` (${earlierPeople} earlier)`) : ""}</span>}
            {card.score !== null && <span className="dk-score">{t("推荐度", "Score")} <b>{Math.round(card.score)}</b></span>}
            {topic.collected && <span className="dk-tag is-plain"><IconCheck size={13} />{t(`已在想法库：${topic.collected.title.slice(0, 12)}`, `In the library: ${topic.collected.title.slice(0, 20)}`)}</span>}
          </div>
        </div>
        <div className="dk-acts">
          <button type="button" className={`dk-btn${topic.voted ? " is-on" : ""}`} disabled={busy} onClick={vote} aria-pressed={topic.voted}><IconThumb size={16} />{t(`点赞 · ${topic.votes}`, `Like · ${topic.votes}`)}</button>
          <button type="button" className="dk-btn" disabled={busy} onClick={dismiss}><IconEyeOff size={16} />{t("先不看", "Not now")}</button>
          {topic.pick ? <button type="button" className="dk-btn" disabled={busy} onClick={() => pick(null)}>{topic.pick === "pin" ? t("取消置顶", "Unpin") : t("放回必看候选", "Back in the running")}</button>
            : topic.must ? <button type="button" className="dk-btn" disabled={busy} onClick={() => pick("drop")}>{t("移出必看", "Not a must-read")}</button>
            : <button type="button" className="dk-btn" disabled={busy} onClick={() => pick("pin")}>{t("置顶必看", "Pin as must-read")}</button>}
          <button type="button" className="dk-btn" onClick={onFocus}>{focus ? <IconShrink size={15} /> : <IconExpand size={15} />}{focus ? t("收起", "Back") : t("展开", "Expand")}</button>
          <span className="dk-pager">
            <button type="button" className="dk-icon-btn" disabled={position.at <= 0} onClick={() => onStep(-1)} aria-label={t("上一张（k）", "Previous (k)")}><IconChevronUp size={16} /></button>
            <span>{position.at + 1}/{position.of}</span>
            <button type="button" className="dk-icon-btn" disabled={position.at >= position.of - 1} onClick={() => onStep(1)} aria-label={t("下一张（j）", "Next (j)")}><IconChevronDown size={16} /></button>
          </span>
        </div>
      </div>

      <div className="dk-grid">
        <section className="dk-pn is-post">
          <div className="dk-pn-h"><IconQuote size={16} /><span>{t("原帖", "The post")}</span>
            <a className="dk-link dk-r" href={card.url} target="_blank" rel="noreferrer noopener">{t("查看 X 原帖", "Open on X")}<IconOut size={13} /></a>
          </div>
          <div className="dk-pn-b">
            <div className="dk-au">
              <span className="dk-av" data-c={AVATAR_COLORS[[...(author.handle ?? author.name)].reduce((n, ch) => n + ch.charCodeAt(0), 0) % AVATAR_COLORS.length]}>{(author.name[0] ?? "?").toUpperCase()}</span>
              <b>{author.name}</b>{author.handle && <span className="dk-handle">@{author.handle}</span>}
              <span className="dk-grow" />
              <span className="dk-time">{clock(card.publishedAt ?? card.receivedAt)}</span><IconX size={13} />
            </div>
            {card.postText ? <p className={`dk-en${showAll || focus ? "" : " is-clamped"}`}>{card.postText}</p> : <p className="dk-muted">{t("Bot 没抄原文，点上面去 X 看。", "The Bot didn't copy the text; open it on X.")}</p>}
            {card.postText && card.postText.length > 420 && !focus && (
              <button type="button" className="dk-link" onClick={() => setShowAll((s) => !s)}>{showAll ? t("收起原文", "Less") : t("看全文", "Read it all")}</button>
            )}
            {card.summary && !/[\u4e00-\u9fff]/.test(card.postText ?? "") && <p className="dk-zh"><b>{t("中文摘要", "In Chinese")}</b>{card.summary}</p>}
            {card.quotedUrl && <a className="dk-link" href={card.quotedUrl} target="_blank" rel="noreferrer noopener">{t("它引用的那条帖子", "The post it quotes")}<IconOut size={13} /></a>}
            {morePosts.length > 0 && (
              <button type="button" className="dk-link" aria-expanded={others || focus} onClick={() => setOthers((o) => !o)}>
                {others || focus ? t("收起其他博主的帖子", "Hide the other posts") : t(`另外 ${morePosts.length} 位博主也在聊`, `${morePosts.length} more posts on this`)}
              </button>
            )}
            {(others || focus) && morePosts.length > 0 && (
              <div className="dk-others">
                {morePosts.map((m) => {
                  const a = who(m.author);
                  return (
                    <div key={m.key} className="dk-op">
                      <div className="dk-au">
                        <b>{a.name || t("另一位博主", "Another blogger")}</b>{a.handle && <span className="dk-handle">@{a.handle}</span>}
                        {m.earlier && <span className="dk-tag is-plain">{t("之前", "Earlier")}</span>}
                        <span className="dk-grow" />
                        {m.at && <span className="dk-time">{clock(m.at)}</span>}
                        <a className="dk-link" href={m.url} target="_blank" rel="noreferrer noopener" aria-label={t("看这条原帖", "Open this post")}><IconOut size={13} /></a>
                      </div>
                      {m.text && <p className="dk-op-text">{m.text}</p>}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        <div className="dk-side">
          <GrokTake card={card} />

          <section className="dk-pn is-idea">
            <div className="dk-pn-h"><IconBranch size={16} /><span>{t("Grok 发散 · 能用在哪", "Where it could go")}</span>
              {!topic.collected && <button type="button" className="dk-btn is-sm dk-r" disabled={busy} onClick={() => collect()}>{t("收进想法库", "Add to ideas")}</button>}
            </div>
            <div className="dk-pn-b">
              {topic.departments.length ? topic.departments.map((d) => (
                <div key={d.id} className="dk-fit">
                  <span className="dk-chip" data-c={deptColor(d.id)}>{d.name}</span>
                  {d.note && <p>{d.note}</p>}
                </div>
              )) : <p className="dk-muted">{t("没对上部门，在「待归类」里。", "No department matched; it is under Unassigned.")}</p>}
              {related && (
                <div className="dk-rel">
                  <span className="dk-sub">{t("想法库里相近的", "Close to an idea")}</span>
                  <b>{related.title}</b>
                  <span className="dk-muted">{t(STATUS_LABEL[related.status].zh, STATUS_LABEL[related.status].en)}{related.collaborators.length ? ` · ${related.collaborators.map((p) => p.name).join(t("、", ", "))}` : ""}</span>
                  {!topic.collected && <button type="button" className="dk-link" disabled={busy} onClick={() => collect(related.ideaId)}><IconPlus size={13} />{t("追加到这个想法", "Add to this idea")}</button>}
                </div>
              )}
            </div>
          </section>

          <Likes topic={topic} busy={busy} onLike={vote} />
        </div>
      </div>
    </div>
  );
}

/** Grok 提炼 (picked 2026-12-01, B with C): one line, a few facts, before → after, up to three steps and one
 *  caution; Grok's own paragraphs stay behind 看 Grok 原话. A card from before the short take shows the three
 *  paragraphs one line each, opening the one pressed; its title above says what it is. */
function GrokTake({ card }: { card: CardView }) {
  const t = useT();
  const [full, setFull] = useState(false);
  const d = card.digest;
  const long: Array<[string, string, string | null]> = [
    ["what", t("是什么", "What"), card.what], ["problem", t("解决什么", "Solves"), card.problem], ["borrow", t("怎么借", "To borrow"), card.borrow],
  ];
  const paragraphs = long.filter(([, , v]) => v).map(([k, label, v]) => <p key={k}><b>{label}</b>{v}</p>);
  return (
    <section className="dk-pn is-grok">
      <div className="dk-pn-h"><IconFile size={16} /><span>{t("Grok 提炼", "Grok's take")}</span><span className="dk-r dk-src">{t("机器写的", "machine-written")}</span></div>
      <div className="dk-pn-b">
        {d ? (
          <>
            {d.gist && <p className="dk-gist">{d.gist}</p>}
            {d.facts.length > 0 && <div className="dk-chips">{d.facts.map((f) => <span key={f} className="dk-fact">{f}</span>)}</div>}
            {(d.before || d.after) && (
              <div className="dk-vs">
                <div className="dk-vs-box is-before"><b>{t("以前", "Before")}</b>{d.before ?? "—"}</div>
                <IconChevronRight size={16} />
                <div className="dk-vs-box is-after"><b>{t("用它以后", "With it")}</b>{d.after ?? "—"}</div>
              </div>
            )}
            {d.steps.length > 0 && (
              <div>
                <p className="dk-sub">{t("怎么试", "To try")}</p>
                <ol className="dk-steps">{d.steps.map((s) => <li key={s}>{s}</li>)}</ol>
              </div>
            )}
            {d.caution && <p className="dk-caution">{t(`注意：${d.caution}`, `Mind: ${d.caution}`)}</p>}
            {paragraphs.length > 0 && <button type="button" className="dk-link" onClick={() => setFull((f) => !f)}>{full ? t("收起原话", "Less") : t("看 Grok 原话", "Grok's full notes")}<IconChevronDown size={13} /></button>}
            {full && <div className="dk-full">{paragraphs}</div>}
          </>
        ) : (
          // Not written yet (the site fills it in within minutes; with model calls off it never does): the Bot's own words.
          <div className="dk-full">{paragraphs}</div>
        )}
      </div>
    </section>
  );
}

/** 点赞 (user, 2026-12-02): anyone may like a topic, no account needed; the most liked show the rest what is
 *  drawing interest, worth thinking further on or building. 认领与试用 is hidden from the page for now. */
function Likes({ topic, busy, onLike }: { topic: TopicView; busy: boolean; onLike: () => void }) {
  const t = useT();
  return (
    <section className="dk-pn is-claim is-like">
      <div className="dk-pn-h"><IconThumb size={16} /><span>{t("点赞", "Likes")}</span>
        <button type="button" className={`dk-btn is-sm dk-r${topic.voted ? "" : " is-primary"}`} disabled={busy} onClick={onLike} aria-pressed={topic.voted}>
          {topic.voted ? t("已点赞 · 取消", "Liked · undo") : t("点个赞", "Like it")}
        </button>
      </div>
      <div className="dk-pn-b">
        <p className="dk-like-n"><b>{topic.votes}</b>{t(" 人点赞", topic.votes === 1 ? " like" : " likes")}</p>
        <p className="dk-muted">{t("觉得值得看就点个赞，不用登录。点赞多的会排在前面，方便大家看哪些最受关注、值得接着想或动手做。", "Like it if it is worth a look; no account needed. The most liked rise to the top, so everyone can see what is drawing interest.")}</p>
      </div>
    </section>
  );
}
