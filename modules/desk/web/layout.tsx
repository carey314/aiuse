// The desk's frame (PRD 8.1): a left column with the pages, the departments in four foldable groups and the
// ideas under way, folding down to its icons; a top bar with the look switch; the page beside them. Three looks
// share one layout: 彩色分区 by default, 便利贴 and 工业仪表 (user, 2026-12-01). Signed-in only; nothing here is
// cached or indexed.
import { createContext, useContext, useEffect, useState } from "react";
import { data, Outlet, useLoaderData, useLocation, type LoaderFunctionArgs, type MetaArgs } from "react-router";
import { Link, NavLink } from "@aihot/web/lib/link";
import { readRaw, writeRaw } from "@aihot/web/lib/browser-storage";
import { L, localeOf, translator, useT, type Phrase } from "@aihot/web/lib/i18n";
import type { AdminMe } from "@aihot/contracts/admin";
import { adminGet, adminGetOrNull, GRAY_HEADERS } from "@aihot/web/lib/admin.server";
import { Avatar, ToastHost } from "./client.tsx";
import { BrandMark, IconBulb, IconChart, IconChevronDown, IconCode, IconFolder, IconHeadset, IconInbox, IconRss, IconSettings, IconSidebar, IconToday, IconUsers } from "./icons.tsx";
import { STATUS_LABEL, type DeskMeta, type IdeaSummary, type TodayView, type TopicView } from "./types.ts";
import css from "./desk.css?url";

export const handle = { chrome: "own" };

export function links() {
  return [{ rel: "stylesheet", href: css }];
}

export function meta({ location }: MetaArgs) {
  const t = translator(localeOf(location.pathname));
  return [{ title: t("AIUSE 工作台", "AIUSE desk") }, { name: "robots", content: "noindex, nofollow" }];
}

export function headers() {
  return GRAY_HEADERS;
}

export async function loader({ request }: LoaderFunctionArgs) {
  const date = new URL(request.url).searchParams.get("date");
  const [me, deskMeta, today, ideas] = await Promise.all([
    adminGetOrNull<AdminMe>(request, "/api/admin/me"),
    adminGet<DeskMeta>(request, "/api/desk/meta"),
    adminGet<TodayView>(request, `/api/desk/today${date ? `?date=${encodeURIComponent(date)}` : ""}`),
    adminGet<{ ideas: IdeaSummary[] }>(request, "/api/desk/ideas"),
  ]);
  return data({ csrf: me?.csrf ?? "", signedIn: !!me, meta: deskMeta, today, ideas: ideas.ideas }, { headers: GRAY_HEADERS });
}

export type DeskData = Awaited<ReturnType<typeof loader>>["data"];

/** The topics a person sees on 今日: judged, and not set aside by them. */
export const visibleTopic = (tp: TopicView) => (tp.lead.state === "selected" || tp.lead.state === "not_selected") && !tp.lead.dismissed;

/** The four groups of PRD 7.2; a department of the site's own making goes under 其他. */
export const GROUPS: Array<{ key: string; label: Phrase; Icon: typeof IconHeadset; ids: string[] }> = [
  { key: "deliver", label: L("交付服务", "Delivery"), Icon: IconHeadset, ids: ["service", "ops", "delivery"] },
  { key: "build", label: L("研发产品", "Engineering"), Icon: IconCode, ids: ["rnd", "product"] },
  { key: "business", label: L("业务", "Business"), Icon: IconChart, ids: ["sales", "marketing", "presales"] },
  { key: "office", label: L("职能", "Operations"), Icon: IconUsers, ids: ["exec", "finance", "hr", "admin", "purchasing"] },
];

export const THEMES: Array<{ key: Theme; label: Phrase }> = [
  { key: "color", label: L("彩色分区", "Color") },
  { key: "note", label: L("便利贴", "Sticky") },
  { key: "gauge", label: L("工业仪表", "Gauge") },
];
type Theme = "color" | "note" | "gauge";
const THEME_KEY = "aiuse.desk.theme";
const LEFT_KEY = "aiuse.desk.left";
const GROUPS_KEY = "aiuse.desk.groups";

/** Lets a page fold the left column for a while (展开 on a card) and give it back. */
const ShellContext = createContext<{ left: boolean; setLeft: (open: boolean, remember?: boolean) => void }>({ left: true, setLeft: () => {} });
export const useShell = () => useContext(ShellContext);

export default function DeskLayout() {
  const t = useT();
  const { meta, today, ideas, signedIn } = useLoaderData<typeof loader>();
  const location = useLocation();
  const [theme, setTheme] = useState<Theme>("color");
  const [left, setLeftState] = useState(true);
  const [open, setOpen] = useState<Record<string, boolean>>({ deliver: true, build: true, business: false, office: false });
  useEffect(() => {
    const saved = readRaw(THEME_KEY);
    if (saved === "color" || saved === "note" || saved === "gauge") setTheme(saved);
    if (readRaw(LEFT_KEY) === "mini") setLeftState(false);
    try { setOpen((o) => ({ ...o, ...JSON.parse(readRaw(GROUPS_KEY) ?? "{}") })); } catch { /* the default folds */ }
  }, []);
  const setLeft = (v: boolean, remember = true) => { setLeftState(v); if (remember) writeRaw(LEFT_KEY, v ? "open" : "mini"); };
  const pickTheme = (v: Theme) => { setTheme(v); writeRaw(THEME_KEY, v); };
  const toggleGroup = (k: string) => setOpen((o) => { const n = { ...o, [k]: !o[k] }; writeRaw(GROUPS_KEY, JSON.stringify(n)); return n; });

  const shown = today.slots.flatMap((s) => s.topics).filter(visibleTopic);
  const counts = new Map<string, number>();
  for (const c of shown) for (const d of c.departments) counts.set(d.id, (counts.get(d.id) ?? 0) + 1);
  const unassigned = shown.filter((c) => !c.departments.length).length;
  const params = new URLSearchParams(location.search);
  const dept = location.pathname.replace(/\/$/, "").endsWith("/desk") ? params.get("dept") : null;
  const deptLink = (id: string | null) => {
    const p = new URLSearchParams(params);
    if (id) p.set("dept", id); else p.delete("dept");
    const q = p.toString();
    return `/desk${q ? `?${q}` : ""}`;
  };
  const departments = meta.departments.filter((d) => d.active);
  const named = new Set(GROUPS.flatMap((g) => g.ids));
  const groups = [...GROUPS, { key: "other", label: L("其他", "Other"), Icon: IconFolder, ids: departments.filter((d) => !named.has(d.id)).map((d) => d.id) }]
    .map((g) => ({ ...g, items: g.ids.map((id) => departments.find((d) => d.id === id)).filter((d): d is NonNullable<typeof d> => !!d) }))
    .filter((g) => g.items.length);
  const underway = ideas.filter((i) => i.status === "doing" || i.status === "evaluating")
    .sort((a, b) => Number(b.status === "doing") - Number(a.status === "doing") || b.updatedAt.localeCompare(a.updatedAt)).slice(0, 2);
  const self = meta.me.person;

  return (
    <ToastHost>
      <ShellContext.Provider value={{ left, setLeft }}>
        <div className="dk" data-theme={theme} data-left={left ? "open" : "mini"}>
          <aside className="dk-nav" aria-label={t("工作台", "Desk")}>
            <div className="dk-brand">
              <span className="dk-logo"><BrandMark size={21} /></span>
              <b className="dk-only-open">AIUSE</b>
              <button type="button" className="dk-icon-btn" onClick={() => setLeft(!left)} aria-label={left ? t("收起左栏", "Fold the left column") : t("展开左栏", "Open the left column")} title={left ? t("收起左栏", "Fold") : t("展开左栏", "Open")}>
                <IconSidebar size={18} />
              </button>
            </div>
            <NavLink to="/desk" end className="dk-nav-item" title={t("今日", "Today")}>
              <IconToday size={19} /><span className="dk-only-open">{t("今日", "Today")}</span><span className="dk-count">{shown.length}</span>
            </NavLink>
            <NavLink to="/desk/ideas" className="dk-nav-item" title={t("想法库", "Ideas")}>
              <IconBulb size={19} /><span className="dk-only-open">{t("想法库", "Ideas")}</span><span className="dk-count">{ideas.length}</span>
            </NavLink>
            <NavLink to="/desk/bloggers" className="dk-nav-item" title={t("博主", "Bloggers")}>
              <IconRss size={19} /><span className="dk-only-open">{t("博主", "Bloggers")}</span>
            </NavLink>

            <div className="dk-sep" />
            <div className="dk-filter-head dk-only-open">
              <span>{t("按部门筛选", "By department")}</span>
              <Link to={deptLink(null)} className={dept ? "" : "is-on"}>{t("全部", "All")}</Link>
            </div>
            {groups.map((g) => {
              const total = g.items.reduce((n, d) => n + (counts.get(d.id) ?? 0), 0);
              const isOpen = open[g.key] ?? false;
              return (
                <div key={g.key} className="dk-group">
                  <button type="button" className={`dk-group-head${isOpen ? "" : " is-closed"}`} aria-expanded={isOpen} title={t(g.label.zh, g.label.en)}
                    onClick={() => { if (!left) { setLeft(true); setOpen((o) => ({ ...o, [g.key]: true })); } else toggleGroup(g.key); }}>
                    <g.Icon size={17} />
                    <span className="dk-only-open">{t(g.label.zh, g.label.en)}</span>
                    {!isOpen && <span className="dk-group-n dk-only-open">{total}</span>}
                    <span className="dk-chev dk-only-open"><IconChevronDown size={15} /></span>
                    {total > 0 && <span className="dk-badge dk-only-mini">{total}</span>}
                  </button>
                  {isOpen && (
                    <div className="dk-group-items dk-only-open">
                      {g.items.map((d) => {
                        const n = counts.get(d.id) ?? 0;
                        return (
                          <Link key={d.id} to={deptLink(dept === d.id ? null : d.id)} className={`dk-dept${n ? "" : " is-zero"}${dept === d.id ? " is-on" : ""}`} aria-current={dept === d.id ? "true" : undefined}>
                            <span>{d.name}</span><span className="dk-count">{n}</span>
                          </Link>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
            <Link to={deptLink(dept === "unassigned" ? null : "unassigned")} className={`dk-group-head dk-solo${dept === "unassigned" ? " is-on" : ""}`} title={t("待归类", "Unassigned")}>
              <IconInbox size={17} /><span className="dk-only-open">{t("待归类", "Unassigned")}</span><span className="dk-group-n dk-only-open">{unassigned}</span>
              {unassigned > 0 && <span className="dk-badge dk-only-mini">{unassigned}</span>}
            </Link>

            <div className="dk-underway">
              <Link to="/desk/ideas" className="dk-underway-head" title={t("想法库在推进", "Ideas under way")}>
                <IconBulb size={17} /><span className="dk-only-open">{t("想法库在推进", "Ideas under way")}</span>
              </Link>
              <div className="dk-only-open">
                {underway.length ? underway.map((i) => (
                  <Link key={i.id} to="/desk/ideas" className="dk-underway-item">
                    <b>{i.title}</b>
                    <span>{t(STATUS_LABEL[i.status].zh, STATUS_LABEL[i.status].en)}{i.nextOwner ? ` · ${i.nextOwner.name}` : ""}</span>
                    {i.nextStep && <span className="dk-clip">{t(`下一步：${i.nextStep}`, `Next: ${i.nextStep}`)}</span>}
                  </Link>
                )) : <p className="dk-muted">{t("还没有在推进的想法", "Nothing under way yet")}</p>}
              </div>
            </div>
          </aside>

          <header className="dk-top">
            <div className="dk-switch" role="group" aria-label={t("换风格", "Look")}>
              {THEMES.map((th) => (
                <button key={th.key} type="button" aria-pressed={theme === th.key} onClick={() => pickTheme(th.key)}>{t(th.label.zh, th.label.en)}</button>
              ))}
            </div>
            <span className="dk-grow" />
            {signedIn
              ? <Link to="/admin" className="dk-icon-btn" aria-label={t("后台", "Back office")} title={t("后台", "Back office")}><IconSettings size={19} /></Link>
              : <Link to="/api/auth/login?return=%2Fdesk" className="dk-login">{t("登录后可操作", "Sign in to act")}</Link>}
            <Avatar person={self ? { id: self.id, name: self.name } : { name: meta.me.name }} size={34} />
          </header>

          <main className="dk-main"><Outlet /></main>
        </div>
      </ShellContext.Provider>
    </ToastHost>
  );
}
