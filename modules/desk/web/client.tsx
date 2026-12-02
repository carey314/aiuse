// The desk's browser side: commands to /api/desk with the session's CSRF token, a toast with an undo,
// and people's faces.
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useRevalidator, useRouteLoaderData } from "react-router";
import { beijingTime, beijingWeekday, monthDay } from "@aihot/contracts/time";
import { useT } from "@aihot/web/lib/i18n";

export const LAYOUT_ID = "desk-layout";

interface LayoutData { csrf: string; signedIn?: boolean }

type Toast = { text: string; undo?: () => void; error?: boolean } | null;
const ToastContext = createContext<(t: Toast) => void>(() => {});

export function ToastHost({ children }: { children: ReactNode }) {
  const t = useT();
  const [toast, setToast] = useState<Toast>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = useCallback((t: Toast) => {
    if (timer.current) clearTimeout(timer.current);
    setToast(t);
    if (t) timer.current = setTimeout(() => setToast(null), t.undo ? 6000 : 3500);
  }, []);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return (
    <ToastContext.Provider value={show}>
      {children}
      {toast && (
        <div className={`dk-toast${toast.error ? " is-error" : ""}`} role="status" aria-live="polite">
          <span>{toast.text}</span>
          {toast.undo && <button type="button" onClick={() => { toast.undo!(); setToast(null); }}>{t("撤销", "Undo")}</button>}
        </div>
      )}
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);

/** A command to the desk's API; null when it failed (the toast says why). */
export function useDeskCommand() {
  const data = useRouteLoaderData(LAYOUT_ID) as LayoutData | undefined;
  const revalidator = useRevalidator();
  const toast = useToast();
  const t = useT();
  const [pending, setPending] = useState<string | null>(null);
  const run = useCallback(async <T,>(method: "POST" | "PATCH" | "PUT", path: string, body?: unknown, opts: { key?: string; revalidate?: boolean } = {}): Promise<T | null> => {
    setPending(opts.key ?? path);
    try {
      const res = await fetch(path, {
        method,
        credentials: "same-origin",
        headers: { "content-type": "application/json", "x-csrf-token": data?.csrf ?? "" },
        body: JSON.stringify(body ?? {}),
      });
      if (res.status === 401) {
        window.location.href = `/api/auth/login?return=${encodeURIComponent(location.pathname + location.search)}`;
        return null;
      }
      const text = await res.text();
      const json = text ? JSON.parse(text) : {};
      if (!res.ok) throw new Error(json?.detail ?? t(`没成功（${res.status}）`, `Failed (${res.status})`));
      if (opts.revalidate !== false) revalidator.revalidate();
      return json as T;
    } catch (error) {
      toast({ text: error instanceof Error && !/fetch/i.test(error.message) ? error.message : t("网络断了，稍后再试", "Network trouble; try again"), error: true });
      return null;
    } finally {
      setPending(null);
    }
  }, [data?.csrf, revalidator, toast, t]);
  return { run, pending };
}

export function Avatar({ person, size = 32 }: { person: { id?: number; name: string } | null; size?: number }) {
  const [failed, setFailed] = useState(false);
  const name = person?.name ?? "?";
  return (
    <span className="dk-avatar" style={{ width: size, height: size, fontSize: Math.round(size * 0.42) }} title={name}>
      {person?.id && !failed
        ? <img src={`/api/desk/people/${person.id}/avatar.svg`} alt="" width={size} height={size} loading="lazy" onError={() => setFailed(true)} />
        : name.slice(0, 1)}
    </span>
  );
}

/** "11月28日 星期六" for a Beijing calendar day. */
export function dayLabel(day: string): string {
  return `${monthDay(day)} ${beijingWeekday(day)}`;
}

/** "08:31" in Beijing time. */
export function clock(iso: string | null | undefined): string {
  return iso ? beijingTime(iso) : "";
}
