// 想法库 as a board (PRD 8.5): five columns by status. Drag a card to another column, or use its menu, to change
// the status; the server holds the rules and answers a move it does not allow. Filters: only mine, a
// department, the blogger it came from.
import { useState, type DragEvent } from "react";
import { useRouteLoaderData, type MetaArgs } from "react-router";
import { localeOf, translator, useT } from "@aihot/web/lib/i18n";
import { titled } from "@aihot/web/lib/seo";
import { GRAY_HEADERS } from "@aihot/web/lib/admin.server";
import { Avatar, useDeskCommand } from "./client.tsx";
import { type DeskData } from "./layout.tsx";
import { deptColor } from "./today.tsx";
import { IconKanban } from "./icons.tsx";
import { STATUS_LABEL, type IdeaSummary, type Status } from "./types.ts";

export function meta({ location }: MetaArgs) {
  const t = translator(localeOf(location.pathname));
  return [{ title: t(titled("想法库"), titled("Ideas")) }, { name: "robots", content: "noindex, nofollow" }];
}

export function headers() {
  return GRAY_HEADERS;
}

const COLUMNS: Status[] = ["idea", "evaluating", "doing", "done", "shelved"];
const handleOf = (author: string) => /^@(\S+)/.exec(author)?.[1] ?? author;

export default function Ideas() {
  const t = useT();
  const { ideas, meta } = useRouteLoaderData("desk-layout") as DeskData;
  const { run, pending } = useDeskCommand();
  const [mine, setMine] = useState(false);
  const [dept, setDept] = useState("");
  const [blogger, setBlogger] = useState("");
  const [over, setOver] = useState<Status | null>(null);
  const me = meta.me.person;

  const bloggers = [...new Set(ideas.flatMap((i) => i.sources.map(handleOf)))].sort((a, b) => a.localeCompare(b));
  const departments = meta.departments.filter((d) => ideas.some((i) => i.departments.some((x) => x.id === d.id)));
  const list = ideas.filter((i) =>
    (!mine || !me || i.proposer?.id === me.id || i.nextOwner?.id === me.id || i.collaborators.some((c) => c.id === me.id))
    && (!dept || i.departments.some((d) => d.id === dept))
    && (!blogger || i.sources.some((s) => handleOf(s) === blogger)));

  const move = (idea: IdeaSummary, to: Status) => {
    if (idea.status === to) return;
    void run("POST", `/api/desk/ideas/${idea.id}/status`, { version: idea.version, to }, { key: `move-${idea.id}` });
  };
  const drop = (e: DragEvent, to: Status) => {
    e.preventDefault();
    setOver(null);
    const idea = ideas.find((i) => i.id === Number(e.dataTransfer.getData("text/plain")));
    if (idea) move(idea, to);
  };

  return (
    <div className="dk-board">
      <div className="dk-board-head">
        <h1><IconKanban size={22} />{t("想法库 · 进程看板", "Ideas · board")}</h1>
        <span className="dk-muted">{t(`${list.length} 条`, `${list.length} ideas`)}</span>
        <span className="dk-grow" />
        {me && <button type="button" className={`dk-btn is-sm${mine ? " is-on" : ""}`} aria-pressed={mine} onClick={() => setMine((m) => !m)}>{t("只看我参与的", "Only mine")}</button>}
        <select value={dept} onChange={(e) => setDept(e.target.value)} aria-label={t("按部门筛", "Department")}>
          <option value="">{t("全部部门", "All departments")}</option>
          {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <select value={blogger} onChange={(e) => setBlogger(e.target.value)} aria-label={t("按博主筛", "Blogger")}>
          <option value="">{t("全部博主", "All bloggers")}</option>
          {bloggers.map((b) => <option key={b} value={b}>@{b}</option>)}
        </select>
      </div>

      <div className="dk-kb">
        {COLUMNS.map((s) => {
          const items = list.filter((i) => i.status === s);
          return (
            <section key={s} className={`dk-col-k${over === s ? " is-over" : ""}`} data-s={s} aria-label={t(STATUS_LABEL[s].zh, STATUS_LABEL[s].en)}
              onDragOver={(e) => { e.preventDefault(); setOver(s); }} onDragLeave={() => setOver((o) => (o === s ? null : o))} onDrop={(e) => drop(e, s)}>
              <div className="dk-col-h"><i className="dk-dot" /><span>{t(STATUS_LABEL[s].zh, STATUS_LABEL[s].en)}</span><span className="dk-muted">{items.length}</span></div>
              {items.map((i) => (
                <article key={i.id} className={`dk-kc${pending === `move-${i.id}` ? " is-moving" : ""}`} data-s={i.status} draggable
                  onDragStart={(e) => { e.dataTransfer.setData("text/plain", String(i.id)); e.dataTransfer.effectAllowed = "move"; }}>
                  {i.departments.length > 0 && <div className="dk-chips">{i.departments.map((d) => <span key={d.id} className="dk-chip" data-c={deptColor(d.id)}>{d.name}</span>)}</div>}
                  <h3>{i.title}</h3>
                  <p className="dk-muted">
                    {i.sources.length ? t(`来自 ${i.sources.map((x) => `@${handleOf(x)}`).join("、")}`, `From ${i.sources.map((x) => `@${handleOf(x)}`).join(", ")}`)
                      : i.proposer ? t(`${i.proposer.name} 手动提出`, `Proposed by ${i.proposer.name}`) : t("手动提出", "Proposed by hand")}
                  </p>
                  {i.nextStep && (
                    <div className="dk-nx">
                      <b>{t("下一步", "Next")}</b>{i.nextStep}
                      {(i.nextOwner || i.nextDue) && <span className="dk-muted">{[i.nextOwner?.name, i.nextDue].filter(Boolean).join(" · ")}</span>}
                    </div>
                  )}
                  <div className="dk-kc-foot">
                    <span className="dk-avs">{i.collaborators.slice(0, 4).map((p) => <Avatar key={p.id} person={p} size={24} />)}</span>
                    <span className="dk-grow" />
                    <select value={i.status} onChange={(e) => move(i, e.target.value as Status)} aria-label={t("改状态", "Status")} disabled={pending !== null}>
                      {COLUMNS.map((x) => <option key={x} value={x}>{t(STATUS_LABEL[x].zh, STATUS_LABEL[x].en)}</option>)}
                    </select>
                  </div>
                </article>
              ))}
              {!items.length && <p className="dk-muted dk-col-empty">{s === "idea" ? t("在今日页点「收进想法库」，会出现在这里。", "Add a card from Today and it shows up here.") : t("拖一张过来", "Drag one here")}</p>}
            </section>
          );
        })}
      </div>
    </div>
  );
}
