// 博主 (PRD 8.8): the accounts Grok Bot reads, maintained here. 在读 and 试读 go into the next run (07:40 /
// 15:40); a recommendation waits as 申请中 for 通过, 先试读一周 or 不通过 with a reason; one that brought
// nothing for a month is flagged so the owner can stop reading it.
import { useState, type FormEvent } from "react";
import { data, useLoaderData, useRouteLoaderData, type LoaderFunctionArgs, type MetaArgs } from "react-router";
import { monthDay } from "@aihot/contracts/time";
import { localeOf, translator, useT } from "@aihot/web/lib/i18n";
import { titled } from "@aihot/web/lib/seo";
import { adminGet, GRAY_HEADERS } from "@aihot/web/lib/admin.server";
import { useDeskCommand, useToast } from "./client.tsx";
import type { DeskData } from "./layout.tsx";
import { deptColor } from "./today.tsx";
import { IconOut, IconPlus, IconRss } from "./icons.tsx";

export function meta({ location }: MetaArgs) {
  const t = translator(localeOf(location.pathname));
  return [{ title: t(titled("博主"), titled("Bloggers")) }, { name: "robots", content: "noindex, nofollow" }];
}

export function headers() {
  return GRAY_HEADERS;
}

type Status = "pending" | "reading" | "trial" | "paused" | "rejected";
interface Blogger {
  handle: string; name: string | null; note: string | null; departments: string[]; status: Status; reason: string | null;
  recommendedBy: string | null; trialUntil: string | null; createdAt: string; cards: number; votes: number; claims: number; lastCard: string | null; quiet: boolean;
}

export async function loader({ request }: LoaderFunctionArgs) {
  return data(await adminGet<{ bloggers: Blogger[] }>(request, "/api/desk/bloggers"), { headers: GRAY_HEADERS });
}

export default function Bloggers() {
  const t = useT();
  const { bloggers } = useLoaderData<typeof loader>();
  const { meta } = useRouteLoaderData("desk-layout") as DeskData;
  const { run, pending } = useDeskCommand();
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const [bad, setBad] = useState(false);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [showOff, setShowOff] = useState(false);
  const busy = pending !== null;
  const departments = meta.departments.filter((d) => d.active);
  const name = (id: string) => departments.find((d) => d.id === id)?.name ?? id;

  const reading = bloggers.filter((b) => b.status === "reading" || b.status === "trial");
  const asks = bloggers.filter((b) => b.status === "pending");
  const off = bloggers.filter((b) => b.status === "paused" || b.status === "rejected");

  const set = async (b: Blogger, status: Status, reason?: string) => {
    const res = await run("PATCH", `/api/desk/bloggers/${b.handle}`, { status, reason }, { key: `b-${b.handle}` });
    if (!res) return;
    setRejecting(null);
    const label = { reading: t("在读", "reading"), trial: t("试读一周", "on a week's trial"), paused: t("暂停", "paused"), rejected: t("不通过", "turned down"), pending: t("申请中", "pending") }[status];
    toast({ text: t(`@${b.handle} 改成${label}，下一批生效`, `@${b.handle} is now ${label}; from the next run`) });
  };
  const add = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const handle = String(f.get("handle") ?? "").trim();
    if (!handle) { setBad(true); return; }
    const res = await run("POST", "/api/desk/bloggers", {
      handle, note: String(f.get("note") ?? ""), status: f.get("trial") ? "trial" : "reading",
      departments: departments.filter((d) => f.get(`d-${d.id}`)).map((d) => d.id),
    }, { key: "b-add" });
    if (!res) return;
    setAdding(false);
    toast({ text: t("加好了，下一批 Grok 就会读", "Added; Grok reads it from the next run") });
  };
  const reject = (e: FormEvent<HTMLFormElement>, b: Blogger) => {
    e.preventDefault();
    const reason = String(new FormData(e.currentTarget).get("reason") ?? "").trim();
    if (reason) void set(b, "rejected", reason);
  };

  return (
    <div className="dk-board dk-bloggers">
      <div className="dk-board-head">
        <h1><IconRss size={22} />{t("博主", "Bloggers")}</h1>
        <span className="dk-muted">{t(`在读 ${reading.length} 个${asks.length ? ` · 申请中 ${asks.length} 个` : ""} · Grok 每批开跑前读这份名单`, `${reading.length} read${asks.length ? ` · ${asks.length} pending` : ""} · Grok reads this list before each run`)}</span>
        <span className="dk-grow" />
        {!adding && <button type="button" className="dk-btn is-sm is-primary" onClick={() => setAdding(true)}><IconPlus size={15} />{t("加一个博主", "Add a blogger")}</button>}
      </div>

      {adding && (
        <form className="dk-form dk-b-form" onSubmit={add} onChange={() => setBad(false)}>
          <div className="dk-form-row">
            <input name="handle" className={bad ? "is-bad" : ""} placeholder={t("X 账号或主页链接，比如 @simonw", "X handle or profile link, e.g. @simonw")} autoComplete="off" />
            <input name="note" placeholder={t("一句话：为什么值得读", "One line: why read them")} maxLength={200} />
          </div>
          <div className="dk-chips">
            {departments.map((d) => (
              <label key={d.id} className="dk-pick"><input type="checkbox" name={`d-${d.id}`} /><span className="dk-chip" data-c={deptColor(d.id)}>{d.name}</span></label>
            ))}
          </div>
          <div className="dk-form-btns">
            <label className="dk-check"><input type="checkbox" name="trial" />{t("先试读一周", "Try for a week first")}</label>
            <span className="dk-grow" />
            <button type="button" className="dk-btn is-sm" onClick={() => setAdding(false)}>{t("取消", "Cancel")}</button>
            <button type="submit" className="dk-btn is-sm is-primary" disabled={busy}>{t("加上", "Add")}</button>
          </div>
        </form>
      )}

      {asks.length > 0 && (
        <section className="dk-b-sec">
          <h2>{t("申请中", "Pending")}</h2>
          {asks.map((b) => (
            <div key={b.handle} className="dk-b-ask">
              <Who b={b} />
              <p>{b.note ?? t("（没写理由）", "(no reason given)")}</p>
              <span className="dk-muted">{b.recommendedBy ? t(`${b.recommendedBy} 推荐`, `Recommended by ${b.recommendedBy}`) : ""}</span>
              {rejecting === b.handle ? (
                <form className="dk-b-reject" onSubmit={(e) => reject(e, b)}>
                  <input name="reason" placeholder={t("写一句原因，会告诉推荐的人", "One line why; the recommender sees it")} autoFocus maxLength={200} />
                  <button type="submit" className="dk-btn is-sm is-primary" disabled={busy}>{t("不通过", "Turn down")}</button>
                  <button type="button" className="dk-btn is-sm" onClick={() => setRejecting(null)}>{t("算了", "Cancel")}</button>
                </form>
              ) : (
                <span className="dk-b-acts">
                  <button type="button" className="dk-btn is-sm is-primary" disabled={busy} onClick={() => set(b, "reading")}>{t("通过", "Pass")}</button>
                  <button type="button" className="dk-btn is-sm" disabled={busy} onClick={() => set(b, "trial")}>{t("先试读一周", "Try a week")}</button>
                  <button type="button" className="dk-btn is-sm" disabled={busy} onClick={() => setRejecting(b.handle)}>{t("不通过", "Turn down")}</button>
                </span>
              )}
            </div>
          ))}
        </section>
      )}

      <section className="dk-b-sec">
        <table className="dk-tbl">
          <thead>
            <tr>
              <th>{t("博主", "Blogger")}</th><th>{t("为什么读", "Why")}</th><th>{t("状态", "Status")}</th>
              <th className="is-num">{t("近 30 天卡片", "Cards, 30 days")}</th><th className="is-num">{t("被 +1", "Votes")}</th><th className="is-num">{t("被认领", "Claims")}</th>
              <th>{t("最近一张", "Latest")}</th><th />
            </tr>
          </thead>
          <tbody>
            {reading.map((b) => (
              <tr key={b.handle}>
                <td><Who b={b} /></td>
                <td className="dk-b-note">
                  {b.note}
                  {b.departments.length > 0 && <span className="dk-chips">{b.departments.map((d) => <span key={d} className="dk-chip" data-c={deptColor(d)}>{name(d)}</span>)}</span>}
                </td>
                <td>
                  {b.status === "trial" ? <span className="dk-tag is-near">{t(`试读到 ${b.trialUntil ? monthDay(b.trialUntil) : ""}`, `Trial to ${b.trialUntil ?? ""}`)}</span> : <span className="dk-tag is-ok">{t("在读", "Reading")}</span>}
                  {b.quiet && <span className="dk-tag is-near">{t("一个月没带来卡片", "Nothing in a month")}</span>}
                </td>
                <td className={`is-num${b.cards ? "" : " is-zero"}`}>{b.cards}</td>
                <td className={`is-num${b.votes ? "" : " is-zero"}`}>{b.votes}</td>
                <td className={`is-num${b.claims ? "" : " is-zero"}`}>{b.claims}</td>
                <td className="dk-muted">{b.lastCard ? monthDay(b.lastCard) : "—"}</td>
                <td className="dk-b-row-acts">
                  {b.status === "trial" && <button type="button" className="dk-btn is-sm" disabled={busy} onClick={() => set(b, "reading")}>{t("转在读", "Keep")}</button>}
                  <button type="button" className="dk-btn is-sm" disabled={busy} onClick={() => set(b, "paused")}>{t("暂停", "Pause")}</button>
                </td>
              </tr>
            ))}
            {!reading.length && <tr><td colSpan={8} className="dk-muted">{t("名单是空的，Grok 这批只会找热帖。", "The list is empty; Grok will only look for hot posts.")}</td></tr>}
          </tbody>
        </table>
      </section>

      {off.length > 0 && (
        <section className="dk-b-sec">
          <button type="button" className="dk-gh dk-gh-btn" aria-expanded={showOff} onClick={() => setShowOff((s) => !s)}>
            <span>{t(`暂停和没通过的 ${off.length} 个`, `${off.length} paused or turned down`)}</span>
          </button>
          {showOff && off.map((b) => (
            <div key={b.handle} className="dk-b-ask">
              <Who b={b} />
              <span className="dk-muted">{b.status === "paused" ? t("暂停", "Paused") : t(`没通过：${b.reason ?? ""}`, `Turned down: ${b.reason ?? ""}`)}</span>
              <span className="dk-b-acts"><button type="button" className="dk-btn is-sm" disabled={busy} onClick={() => set(b, "reading")}>{t("恢复在读", "Read again")}</button></span>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

function Who({ b }: { b: Blogger }) {
  const t = useT();
  return (
    <span className="dk-who">
      <span className="dk-av" data-c="slate">{(b.name ?? b.handle)[0]!.toUpperCase()}</span>
      <span>
        <b>{b.name ?? b.handle}</b>
        <a className="dk-handle" href={`https://x.com/${b.handle}`} target="_blank" rel="noreferrer noopener" aria-label={t(`在 X 上看 @${b.handle}`, `@${b.handle} on X`)}>@{b.handle}<IconOut size={12} /></a>
      </span>
    </span>
  );
}
