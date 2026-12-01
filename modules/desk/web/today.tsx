// 今日: the day's selected cards as a morning paper. The best one leads with why it was picked and who is
// already on something like it; the next three sit beside it; the rest follow by batch. A department
// filters everything. 收进想法库 makes the card an idea; 先不看 takes it off this person's list, with an undo.
import { useMemo, useState } from "react";
import { data, useLoaderData, useRouteLoaderData, type LoaderFunctionArgs, type MetaArgs } from "react-router";
import { adminGet, GRAY_HEADERS } from "@aihot/web/lib/admin.server";
import { Link } from "@aihot/web/lib/link";
import { localeOf, translator, useT } from "@aihot/web/lib/i18n";
import { scrollBehavior } from "@aihot/web/lib/motion";
import { Avatar, clock, dayLabel, useDeskCommand, useToast } from "./client.tsx";
import { CategoryIcon, DepartmentIcon, IconArrowUpRight, IconCheck, IconChevronRight } from "./icons.tsx";
import { STATUS_LABEL, type CardView, type DeskMeta, type TodayView } from "./types.ts";

export function meta({ location }: MetaArgs) {
  const t = translator(localeOf(location.pathname));
  return [{ title: t("今日 · AIUSE", "Today · AIUSE") }, { name: "robots", content: "noindex, nofollow" }];
}

export function headers() {
  return GRAY_HEADERS;
}

export async function loader({ request }: LoaderFunctionArgs) {
  const date = new URL(request.url).searchParams.get("date");
  const today = await adminGet<TodayView>(request, `/api/desk/today${date ? `?date=${encodeURIComponent(date)}` : ""}`);
  return data({ today }, { headers: GRAY_HEADERS });
}

/** Departments shown even with nothing today, so an empty one reads as empty rather than missing. */
const ALWAYS_SHOWN = ["service", "rnd", "finance", "presales", "sales"];

const byScore = (a: CardView, b: CardView) => (b.score ?? 0) - (a.score ?? 0) || b.receivedAt.localeCompare(a.receivedAt);

export default function Today() {
  const t = useT();
  const { today } = useLoaderData<typeof loader>();
  const layout = useRouteLoaderData("desk-layout") as { meta: DeskMeta } | undefined;
  const windows = layout?.meta.windows;
  const departments = layout?.meta.departments.filter((d) => d.active) ?? [];
  const [hidden, setHidden] = useState<ReadonlySet<number>>(new Set());
  const [department, setDepartment] = useState<string | null>(null);
  const [focus, setFocus] = useState<number | null>(null);
  const hide = (id: number) => setHidden((h) => new Set(h).add(id));
  const unhide = (id: number) => setHidden((h) => { const n = new Set(h); n.delete(id); return n; });

  const all = useMemo(() => today.slots.flatMap((s) => s.cards), [today]);
  // Grok 已经筛过一遍，引擎的门槛是给公开资讯站定的；先把打完分的都摆出来按分数排，攒够 +1 和先不看再校准（用户 12-01 定）。
  const shown = all.filter((c) => (c.state === "selected" || c.state === "not_selected") && !c.dismissed && !hidden.has(c.id));
  const inDept = department ? shown.filter((c) => c.departments.some((d) => d.id === department)) : shown;
  const ranked = [...inDept].sort(byScore);
  // 也值得看 swaps a card into the lead, where its actions are; the order of the rest stays.
  const top = ranked.slice(0, 4);
  const lead = top.find((c) => c.id === focus) ?? top[0] ?? null;
  const also = top.filter((c) => c !== lead);
  const rest = ranked.slice(4);
  const counts = new Map<string, number>();
  for (const c of shown) for (const d of c.departments) counts.set(d.id, (counts.get(d.id) ?? 0) + 1);
  const unassigned = shown.filter((c) => !c.departments.length).length;
  const processing = all.filter((c) => c.state === "processing").length;
  const failed = all.filter((c) => c.state === "failed").length;

  return (
    <>
      <div className="dk-status">
        <span>{dayLabel(today.date)}</span>
        {today.slots.map((s) => {
          const label = windows?.[s.slot].label ?? s.slot;
          return (
            <span key={s.slot} className="dk-status-item">
              <span className={`dk-dot${s.run ? "" : " is-wait"}`} />
              {s.run ? t(`${label}已到 ${clock(s.run.firstAt)}`, `${s.slot === "am" ? "Morning" : "Evening"} batch in at ${clock(s.run.firstAt)}`)
                : t(`${label}还没到（${windows?.[s.slot].at ?? ""} 开跑）`, `${s.slot === "am" ? "Morning" : "Evening"} batch not in yet`)}
            </span>
          );
        })}
        {processing > 0 && <span>{t(`还有 ${processing} 张在处理`, `${processing} still being judged`)}</span>}
        {failed > 0 && <span>{t(`${failed} 张处理失败`, `${failed} failed`)}</span>}
      </div>

      {!lead ? (
        <Empty filtered={!!department} anyArrived={today.slots.some((s) => s.run)} processing={processing} onClear={() => setDepartment(null)} />
      ) : (
        <div className="dk-lead-grid">
          <section aria-labelledby="dk-lead-title">
            <div className="dk-section"><h2 id="dk-lead-title">{t("今日头条", "Top story")}</h2></div>
            <Lead card={lead} onHide={hide} onUnhide={unhide} />
          </section>
          {also.length > 0 && (
            <section aria-labelledby="dk-also-title">
              <div className="dk-section"><h2 id="dk-also-title">{t("也值得看", "Also worth a look")}</h2></div>
              <div className="dk-also">
                {also.map((c) => (
                  <AlsoItem key={c.id} card={c} onPick={() => {
                    setFocus(c.id);
                    document.getElementById("dk-lead-title")?.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
                  }} />
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {(shown.length > 0 || department) && (
        <section aria-labelledby="dk-dept-title" className="dk-dept-section">
          <div className="dk-section">
            <h2 id="dk-dept-title">{t("按部门看", "By department")}</h2>
            {department && <button type="button" className="dk-btn dk-btn-text dk-btn-sm dk-more" onClick={() => setDepartment(null)}>{t("看全部", "Show all")}</button>}
          </div>
          <div className="dk-depts">
            {departments
              .filter((d) => counts.has(d.id) || ALWAYS_SHOWN.includes(d.id))
              .sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0) || a.sort - b.sort)
              .map((d) => {
                const n = counts.get(d.id) ?? 0;
                return (
                  <button key={d.id} type="button" className={`dk-card dk-dept${n ? "" : " is-empty"}`} aria-pressed={department === d.id}
                    disabled={!n} onClick={() => setDepartment((cur) => (cur === d.id ? null : d.id))}>
                    <DepartmentIcon id={d.id} size={26} />
                    <span className="dk-name">{d.name}</span>
                    <span className="dk-count">{n}</span>
                  </button>
                );
              })}
            {unassigned > 0 && (
              <Link to="/desk/departments" className="dk-card dk-dept">
                <DepartmentIcon id="unassigned" size={26} />
                <span className="dk-name">{t("待归类", "Unassigned")}</span>
                <span className="dk-count">{unassigned}</span>
              </Link>
            )}
          </div>
        </section>
      )}

      {(["am", "pm"] as const).map((slot) => {
        const cards = rest.filter((c) => c.slot === slot);
        if (!cards.length) return null;
        const w = windows?.[slot];
        return (
          <section key={slot} className="dk-batch" aria-labelledby={`dk-batch-${slot}`}>
            <div className="dk-section">
              <h2 id={`dk-batch-${slot}`}>{w ? `${w.label} ${w.at}` : slot}</h2>
              <span className="dk-sub">{t(`其余 ${cards.length} 张`, `${cards.length} more`)}</span>
            </div>
            <div className="dk-rows">
              {cards.map((c) => <Row key={c.id} card={c} onHide={hide} onUnhide={unhide} />)}
            </div>
          </section>
        );
      })}
    </>
  );
}

function useCardActions(card: CardView, onHide: (id: number) => void, onUnhide: (id: number) => void) {
  const t = useT();
  const { run, pending } = useDeskCommand();
  const toast = useToast();
  const collect = async (ideaId?: number) => {
    const res = await run<{ ideaId: number; created: boolean }>("POST", `/api/desk/cards/${card.id}/collect`, ideaId ? { mode: "append", ideaId } : {}, { key: `collect-${card.id}` });
    if (!res) return;
    toast({ text: ideaId ? t("已追加为这条想法的来源", "Added as a source of that idea")
      : res.created ? t("已收进想法库，落地草稿在写", "In the idea library; the draft is being written")
      : t("这张卡已经在想法库里了", "This card is already in the library") });
  };
  const dismiss = async () => {
    onHide(card.id);
    const res = await run("POST", `/api/desk/cards/${card.id}/dismiss`, {}, { key: `dismiss-${card.id}`, revalidate: false });
    if (!res) return onUnhide(card.id);
    toast({
      text: t(`「${card.title.slice(0, 12)}」先不看了`, `Set aside “${card.title.slice(0, 20)}”`),
      undo: async () => {
        onUnhide(card.id);
        await run("POST", `/api/desk/cards/${card.id}/dismiss`, { undo: true }, { key: `undo-${card.id}` });
      },
    });
  };
  return { collect, dismiss, busy: pending !== null };
}

/** The card's first character on a dark tile, standing in for a product's mark. */
function Glyph({ title }: { title: string }) {
  const ch = title.replace(/^[\s\p{Ps}\p{Pi}"']+/u, "").slice(0, 1) || "·";
  return <span className="dk-glyph" aria-hidden="true">{ch}</span>;
}

function Lead({ card, onHide, onUnhide }: { card: CardView; onHide: (id: number) => void; onUnhide: (id: number) => void }) {
  const t = useT();
  const { collect, dismiss, busy } = useCardActions(card, onHide, onUnhide);
  const related = card.related[0];
  const people = related?.collaborators.map((p) => p.name).join(t("、", ", "));
  const why = card.reason ?? (related ? t(`${people || "有人"}在推进「${related.title}」，这个可以直接接上`, `${people || "Someone"} is on “${related.title}”; this fits right in`) : null);
  return (
    <article className="dk-card dk-lead">
      <div className="dk-lead-head">
        <Glyph title={card.title} />
        <div className="dk-lead-title">
          <h3><a href={card.url} target="_blank" rel="noreferrer noopener">{card.title}</a></h3>
          <div className="dk-meta">
            {card.score !== null && <span>{t("推荐度", "Score")}<span className="dk-score">{Math.round(card.score)}</span></span>}
            {card.voices > 1 && <span className="dk-dotsep" />}
            {card.voices > 1 && <span>{t(`${card.voices} 位博主在聊`, `${card.voices} people posting`)}</span>}
            <span className="dk-dotsep" />
            <span>{card.author ?? ""} {clock(card.publishedAt ?? card.receivedAt)}</span>
          </div>
        </div>
      </div>
      {why && <p className="dk-why"><b>{t("为什么推荐：", "Why: ")}</b>{why}</p>}
      <dl className="dk-facts">
        {card.what && (<><dt>{t("是什么", "What")}</dt><dd>{card.what}</dd></>)}
        {card.problem && (<><dt>{t("解决什么", "Solves")}</dt><dd>{card.problem}</dd></>)}
        {card.borrow && (<><dt>{t("可借的做法", "To borrow")}</dt><dd>{card.borrow}</dd></>)}
      </dl>
      {card.departments.length > 0 && (
        <div className="dk-tags">{card.departments.map((d) => <span key={d.id} className="dk-tag" title={d.note ?? undefined}>{d.name}</span>)}</div>
      )}
      <div className="dk-lead-foot">
        {card.collected ? (
          <span className="dk-joined"><IconCheck size={18} />{t("已收录 → ", "In the library → ")}<Link to={`/desk/ideas/${card.collected.ideaId}`}>{card.collected.title}</Link></span>
        ) : (
          <>
            <button type="button" className="dk-btn dk-btn-primary" disabled={busy} onClick={() => collect()}>{t("收进想法库", "Add to ideas")}</button>
            <button type="button" className="dk-btn" disabled={busy} onClick={dismiss}>{t("先不看", "Not now")}</button>
          </>
        )}
        {related && (
          <span className="dk-follow">
            <span className="dk-avatars">{related.collaborators.slice(0, 3).map((p) => <Avatar key={p.id} person={p} size={30} />)}</span>
            <span>
              <Link to={`/desk/ideas/${related.ideaId}`}>
                {people ? t(`${people}在跟进「${related.title}」`, `${people} on “${related.title}”`) : t(`相关「${related.title}」`, `Related: “${related.title}”`)} · {t(STATUS_LABEL[related.status].zh, STATUS_LABEL[related.status].en)}
              </Link>
              {!card.collected && <> · <button type="button" className="dk-append" disabled={busy} onClick={() => collect(related.ideaId)}>{t("追加进去", "Add to it")}</button></>}
            </span>
          </span>
        )}
      </div>
    </article>
  );
}

function AlsoItem({ card, onPick }: { card: CardView; onPick: () => void }) {
  const t = useT();
  return (
    <button type="button" className="dk-card dk-also-item" onClick={onPick} aria-label={t(`把「${card.title}」放到头条`, `Show “${card.title}” as the top story`)}>
      <span className="dk-icon-tile"><CategoryIcon category={card.category} size={26} /></span>
      <span className="dk-body">
        <h4>{card.title}</h4>
        <p>{card.what ?? card.summary ?? ""}</p>
      </span>
      {card.score !== null && <span className="dk-also-score">{t("推荐度", "Score")}<b>{Math.round(card.score)}</b></span>}
      <IconChevronRight className="dk-chev" size={20} />
    </button>
  );
}

function Row({ card, onHide, onUnhide }: { card: CardView; onHide: (id: number) => void; onUnhide: (id: number) => void }) {
  const t = useT();
  const { collect, dismiss, busy } = useCardActions(card, onHide, onUnhide);
  const related = card.related[0];
  return (
    <article className="dk-card dk-row" id={`dk-card-${card.id}`}>
      <div className="dk-row-head">
        <Glyph title={card.title} />
        <h4>{card.title}</h4>
        {card.score !== null && <span className="dk-score-n">{Math.round(card.score)}</span>}
      </div>
      {(card.what || card.summary) && <p>{card.what ?? card.summary}</p>}
      {related && (
        <div className="dk-hint">{t("接上：", "Fits: ")}<Link to={`/desk/ideas/${related.ideaId}`}>{related.title} · {t(STATUS_LABEL[related.status].zh, STATUS_LABEL[related.status].en)}</Link></div>
      )}
      <div className="dk-row-foot">
        {card.departments.map((d) => <span key={d.id} className="dk-tag">{d.name}</span>)}
        <a className="dk-link-out" href={card.url} target="_blank" rel="noreferrer noopener">{card.author ?? t("原帖", "Post")}<IconArrowUpRight size={14} /></a>
        <span className="dk-actions">
          {card.collected ? (
            <span className="dk-joined"><IconCheck size={16} />{t("已收录", "In the library")}</span>
          ) : (
            <>
              <button type="button" className="dk-btn dk-btn-sm" disabled={busy} onClick={dismiss}>{t("先不看", "Not now")}</button>
              <button type="button" className="dk-btn dk-btn-sm dk-btn-primary" disabled={busy} onClick={() => collect()}>{t("收进想法库", "Add to ideas")}</button>
            </>
          )}
        </span>
      </div>
    </article>
  );
}

function Empty({ filtered, anyArrived, processing, onClear }: { filtered: boolean; anyArrived: boolean; processing: number; onClear: () => void }) {
  const t = useT();
  if (filtered) return (
    <div className="dk-card dk-empty">
      <h3>{t("这个部门今天没有", "Nothing for this department today")}</h3>
      <p>{t("换一个部门看看。", "Try another department.")}</p>
      <button type="button" className="dk-btn" onClick={onClear}>{t("看全部", "Show all")}</button>
    </div>
  );
  if (processing) return (
    <div className="dk-card dk-empty">
      <h3>{t("卡片到了，还在挑", "Cards are in and being judged")}</h3>
      <p>{t(`${processing} 张正在打分和写摘要，一般几分钟就好。`, `${processing} are being scored and summarized; usually a few minutes.`)}</p>
    </div>
  );
  if (anyArrived) return (
    <div className="dk-card dk-empty">
      <h3>{t("今天推来的都没进精选", "Nothing today made the cut")}</h3>
      <p>{t("可以去后台「没选上」里看看筛得准不准。", "See what was left out in the back office.")}</p>
    </div>
  );
  return (
    <div className="dk-card dk-empty">
      <h3>{t("今天的卡片还没到", "Today's cards are not in yet")}</h3>
      <p>{t("Grok Bot 每天 08:30 和 20:30 各跑一次，到点没推来会发钉钉提醒。", "Grok Bot runs at 08:30 and 20:30; a missing batch sends a DingTalk alert.")}</p>
    </div>
  );
}
