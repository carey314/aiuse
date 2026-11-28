// The desk's frame: its own top bar on a computer and tab bar on a phone, around every desk page.
// Signed-in only; nothing here is cached or indexed.
import { data, Outlet, useLoaderData, type LoaderFunctionArgs, type MetaArgs } from "react-router";
import { NavLink } from "@aihot/web/lib/link";
import { L, localeOf, translator, useT } from "@aihot/web/lib/i18n";
import type { AdminMe } from "@aihot/contracts/admin";
import { adminGet, GRAY_HEADERS } from "@aihot/web/lib/admin.server";
import { Avatar, ToastHost } from "./client.tsx";
import { IconLayers, IconPen, IconToday, IconUsers } from "./icons.tsx";
import type { DeskMeta } from "./types.ts";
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
  const [me, deskMeta] = await Promise.all([adminGet<AdminMe>(request, "/api/admin/me"), adminGet<DeskMeta>(request, "/api/desk/meta")]);
  return data({ csrf: me.csrf, meta: deskMeta }, { headers: GRAY_HEADERS });
}

const NAV = [
  { to: "/desk", label: L("今日", "Today"), end: true, Icon: IconToday },
  { to: "/desk/ideas", label: L("想法库", "Ideas"), end: false, Icon: IconLayers },
  { to: "/desk/departments", label: L("部门", "Departments"), end: false, Icon: IconUsers },
  { to: "/desk/new", label: L("提一个想法", "New idea"), short: L("提想法", "New"), end: false, Icon: IconPen },
];

export default function DeskLayout() {
  const t = useT();
  const { meta } = useLoaderData<typeof loader>();
  const self = meta.me.person;
  return (
    <ToastHost>
      <div className="dk">
        <header className="dk-top">
          <div className="dk-top-in">
            <NavLink to="/desk" end className="dk-brand" aria-label={t("AIUSE 今日", "AIUSE today")}>
              <span className="dk-mark" aria-hidden="true" />
              AIUSE
            </NavLink>
            <nav className="dk-nav" aria-label={t("工作台", "Desk")}>
              {NAV.map((n) => (
                <NavLink key={n.to} to={n.to} end={n.end}>{t(n.label.zh, n.label.en)}</NavLink>
              ))}
            </nav>
            <div className="dk-top-side">
              <Avatar person={self ? { id: self.id, name: self.name } : { name: meta.me.name }} size={34} />
            </div>
          </div>
        </header>
        <main className="dk-main">
          <Outlet />
        </main>
        <nav className="dk-tabs" aria-label={t("工作台", "Desk")}>
          {NAV.map(({ to, label, short, end, Icon }) => (
            <NavLink key={to} to={to} end={end}>
              <Icon size={22} />
              <span>{t((short ?? label).zh, (short ?? label).en)}</span>
            </NavLink>
          ))}
        </nav>
      </div>
    </ToastHost>
  );
}
