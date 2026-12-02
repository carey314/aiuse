// The desk's HTTP routes. Grok Bot pushes with its own token (never an admin session); everything else is
// the signed-in admin's, through the engine's admin guard (session, CSRF on writes, no-store).
import { randomBytes, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { credential } from "@aihot/backend/config";
import { actorOf, cookie, parseCookies, sessionPrincipal, type AdminPrincipal } from "@aihot/backend/admin/auth";
import { adminHandler } from "@aihot/api/routes/admin-auth";
import { clientIp, sendProblem } from "@aihot/api/http/respond";
import { INTAKE_WINDOWS } from "@aihot/site";
import { DeskError } from "../backend/common.ts";
import { pushCards, recentUrls } from "../backend/intake.ts";
import { cardsWhere, dismiss, setPick, today, type CardState } from "../backend/cards.ts";
import { claim, startWork, vote, withdrawClaim } from "../backend/claims.ts";
import { addBlogger, listBloggers, readingList, updateBlogger } from "../backend/bloggers.ts";
import { addNote, changeStatus, collectCard, createIdea, ideaDetail, listIdeas, nextStatuses, STATUS_LABELS, STATUSES, updateIdea } from "../backend/ideas.ts";
import { regenerate, saveHumanDraft } from "../backend/drafts.ts";
import { createDepartment, createPerson, listDepartments, listPeople, selfPerson, updateDepartment, updatePerson } from "../backend/directory.ts";
import { similar } from "../backend/search.ts";
import { recentAlerts } from "../backend/alerts.ts";
import { recentRuns } from "../backend/runs.ts";
import { avatarSvg } from "../backend/avatar.ts";

const PLACEHOLDER = /^(|changeme|change-me|placeholder|xxx+|todo|test|dev|your[-_]?token.*)$/i;

/** Constant-time check of INTAKE_TOKEN; unset, short or a placeholder rejects everything. */
function intakeAuthorized(req: FastifyRequest): boolean {
  const expected = credential("auth", "INTAKE_TOKEN") ?? "";
  if (PLACEHOLDER.test(expected) || expected.length < 32) return false;
  const given = /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? "")?.[1]?.trim() ?? "";
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

const RATE_LIMIT = Math.max(0, Math.floor(Number(process.env.INTAKE_RATE_LIMIT ?? 10) || 0));
const windows = new Map<string, number[]>();
function limited(key: string): boolean {
  return limitedBy(key, RATE_LIMIT);
}
function limitedBy(key: string, max: number): boolean {
  if (!max) return false;
  const now = Date.now();
  if (windows.size > 5000) windows.clear();
  const list = (windows.get(key) ?? []).filter((t) => now - t < 60_000);
  const over = list.length >= max;
  if (!over) list.push(now);
  windows.set(key, list);
  return over;
}

async function intake(req: FastifyRequest, reply: FastifyReply, fn: () => Promise<unknown>) {
  reply.header("Cache-Control", "no-store");
  if (!intakeAuthorized(req)) return reply.code(401).type("text/plain; charset=utf-8").send("Unauthorized");
  if (limited(`intake:${clientIp(req)}`)) return reply.code(429).header("Retry-After", "60").send({ ok: false, error: "rate limited" });
  try {
    return await fn();
  } catch (error) {
    if (error instanceof DeskError) return reply.code(error.status).send({ ok: false, error: error.message, code: error.code });
    req.log.error({ err: error }, "desk intake failed");
    return reply.code(500).send({ ok: false, error: "internal error" });
  }
}

type Handler = (req: FastifyRequest, reply: FastifyReply, actor: string, admin: AdminPrincipal) => Promise<unknown>;

/** The engine's admin guard, with the desk's own errors answered as problems. */
function desk(fn: Handler) {
  return adminHandler(async (req, reply, admin) => {
    try {
      return await fn(req, reply, actorOf(admin), admin);
    } catch (error) {
      if (error instanceof DeskError) return sendProblem(req, reply, { status: error.status, code: error.code, detail: error.message });
      throw error;
    }
  });
}

type ReadHandler = (req: FastifyRequest, reply: FastifyReply, actor: string, admin: AdminPrincipal | null) => Promise<unknown>;

/**
 * The desk is open for reading: anyone can look at today's cards, the idea library and the bloggers.
 * Changing something still goes through `desk`: no session, no write. A visitor reads as the actor in
 * their 点赞 cookie (or "visitor" before they have one), so their own likes show as theirs.
 */
function deskRead(fn: ReadHandler) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    reply.header("Cache-Control", "no-store");
    if (req.method !== "GET" && req.method !== "HEAD") {
      reply.header("Allow", "GET, HEAD");
      return sendProblem(req, reply, { status: 405, code: "method_not_allowed", detail: "The desk is read-only without signing in." });
    }
    const admin = await sessionPrincipal(req.headers.cookie);
    try {
      return await fn(req, reply, admin ? actorOf(admin) : visitorOf(req) ?? "visitor", admin);
    } catch (error) {
      if (error instanceof DeskError) return sendProblem(req, reply, { status: error.status, code: error.code, detail: error.message });
      throw error;
    }
  };
}

/**
 * 点赞 needs no account (user, 2026-12-02: 点赞多的给大家参考). A visitor is a random id in a cookie, so one
 * browser likes a topic once and can take it back; a signed-in admin likes as themselves. Likes from one
 * address are capped, so a script cannot pile them up quickly.
 */
const VISITOR_COOKIE = "aiuse_visitor";
const visitorOf = (req: FastifyRequest) => {
  const id = parseCookies(req.headers.cookie)[VISITOR_COOKIE];
  return id && /^[a-f0-9]{32}$/.test(id) ? `visitor:${id}` : null;
};
const LIKES_PER_MINUTE = 20;
function like(fn: (req: FastifyRequest, actor: string) => Promise<unknown>) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    reply.header("Cache-Control", "no-store");
    const admin = await sessionPrincipal(req.headers.cookie);
    let actor = admin ? actorOf(admin) : visitorOf(req);
    if (!admin) {
      if (limitedBy(`like:${clientIp(req)}`, LIKES_PER_MINUTE)) return reply.code(429).header("Retry-After", "60").send({ ok: false, error: "点得太快了，稍后再试" });
      if (!actor) {
        const id = randomBytes(16).toString("hex");
        reply.header("Set-Cookie", cookie(VISITOR_COOKIE, id, 365 * 86400, req.protocol === "https"));
        actor = `visitor:${id}`;
      }
    }
    try {
      return await fn(req, actor!);
    } catch (error) {
      if (error instanceof DeskError) return sendProblem(req, reply, { status: error.status, code: error.code, detail: error.message });
      throw error;
    }
  };
}

const params = (req: FastifyRequest) => req.params as Record<string, string>;
const query = (req: FastifyRequest) => req.query as Record<string, string | undefined>;
const idOf = (req: FastifyRequest) => {
  const id = Number(params(req).id);
  if (!Number.isInteger(id) || id <= 0) throw new DeskError(400, "invalid_request", "id 不对");
  return id;
};
const CARD_STATES = new Set(["processing", "selected", "not_selected", "failed", "unassigned"]);

export function registerDeskRoutes(app: FastifyInstance) {
  app.post("/api/intake/cards", { bodyLimit: 256 * 1024 }, (req, reply) => intake(req, reply, () => pushCards(req.body)));
  app.get("/api/intake/recent-urls", (req, reply) => intake(req, reply, () => recentUrls(Number(query(req).hours ?? 48))));
  app.get("/api/intake/bloggers", (req, reply) => intake(req, reply, () => readingList()));

  app.get("/api/desk/meta", deskRead(async (_req, _reply, actor, admin) => ({
    me: { name: admin?.name ?? "访客", person: await selfPerson(actor) },
    departments: await listDepartments({ includeInactive: true }),
    // People carry contact details and accounts; only the signed-in admin sees them.
    people: admin ? await listPeople({ includeInactive: true }) : [],
    statuses: STATUSES.map((key) => ({ key, label: STATUS_LABELS[key], next: nextStatuses(key, null) })),
    windows: INTAKE_WINDOWS,
  })));

  app.get("/api/desk/today", deskRead(async (req, _reply, actor) => today(query(req).date, actor)));
  app.get("/api/desk/cards", deskRead(async (req, _reply, actor) => {
    const q = query(req);
    const state = q.state && CARD_STATES.has(q.state) ? (q.state as CardState | "unassigned") : undefined;
    return { cards: await cardsWhere({ state, department: q.department || undefined, days: q.days ? Number(q.days) : undefined }, actor) };
  }));
  app.post("/api/desk/cards/:id/dismiss", desk(async (req, _reply, actor) => dismiss(idOf(req), actor, (req.body as { undo?: boolean } | null)?.undo === true)));
  app.post("/api/desk/cards/:id/collect", desk(async (req, _reply, actor) => collectCard(idOf(req), req.body, actor)));
  app.post("/api/desk/cards/:id/vote", like(async (req, actor) => vote(idOf(req), actor, (req.body as { undo?: boolean } | null)?.undo === true)));
  app.post("/api/desk/cards/:id/claims", desk(async (req, _reply, actor, admin) => claim(idOf(req), req.body, actor, admin.name)));
  app.post("/api/desk/cards/:id/claims/:claimId/withdraw", desk(async (req) => {
    const claimId = Number(params(req).claimId);
    if (!Number.isInteger(claimId) || claimId <= 0) throw new DeskError(400, "invalid_request", "认领 id 不对");
    return withdrawClaim(idOf(req), claimId);
  }));
  app.post("/api/desk/cards/:id/start", desk(async (req, _reply, actor) => startWork(idOf(req), actor)));
  app.post("/api/desk/cards/:id/pick", desk(async (req) => setPick(idOf(req), req.body)));

  app.get("/api/desk/ideas", deskRead(async (req) => {
    const q = query(req);
    return { ideas: await listIdeas({ status: q.status, department: q.department, person: q.person ? Number(q.person) : undefined, q: q.q }) };
  }));
  app.post("/api/desk/ideas", desk(async (req, _reply, actor) => createIdea(req.body, actor)));
  app.get("/api/desk/ideas/:id", deskRead(async (req) => ideaDetail(idOf(req))));
  app.patch("/api/desk/ideas/:id", desk(async (req, _reply, actor) => updateIdea(idOf(req), req.body, actor)));
  app.post("/api/desk/ideas/:id/status", desk(async (req, _reply, actor) => changeStatus(idOf(req), req.body, actor)));
  app.post("/api/desk/ideas/:id/notes", desk(async (req, _reply, actor) => addNote(idOf(req), req.body, actor)));
  app.post("/api/desk/ideas/:id/drafts", desk(async (req, _reply, actor) => regenerate(idOf(req), actor)));
  app.put("/api/desk/ideas/:id/draft", desk(async (req, _reply, actor) => saveHumanDraft(idOf(req), req.body, actor)));

  app.get("/api/desk/bloggers", deskRead(async () => ({ bloggers: await listBloggers() })));
  app.post("/api/desk/bloggers", desk(async (req, _reply, actor) => addBlogger(req.body, actor)));
  app.patch("/api/desk/bloggers/:handle", desk(async (req) => updateBlogger(params(req).handle!, req.body)));

  app.get("/api/desk/similar", deskRead(async (req) => similar(query(req).q ?? "")));

  app.post("/api/desk/departments", desk(async (req) => createDepartment(req.body)));
  app.patch("/api/desk/departments/:id", desk(async (req) => updateDepartment(params(req).id!, req.body)));
  app.post("/api/desk/people", desk(async (req, _reply, actor) => createPerson(req.body, actor)));
  app.patch("/api/desk/people/:id", desk(async (req, _reply, actor) => updatePerson(idOf(req), req.body, actor)));

  app.get("/api/desk/people/:id/avatar.svg", deskRead(async (req, reply) => {
    const svg = await avatarSvg(idOf(req));
    return reply.header("Cache-Control", "private, max-age=86400").type("image/svg+xml; charset=utf-8").send(svg);
  }));

  app.get("/api/desk/runs", desk(async () => ({ runs: await recentRuns(30), alerts: await recentAlerts(30) })));
}
