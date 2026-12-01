// The desk's backend: Grok Bot's intake, the idea library, matching and the missing-batch check.
import { defineServerModule } from "@aihot/backend/modules";
import { registerDeskRoutes } from "./api/routes.ts";
import { draftQueue } from "./backend/drafts.ts";
import { matchNewCards, reviewDepartments } from "./backend/match.ts";
import { writeDigests } from "./backend/digest.ts";
import { checkIntake } from "./backend/alerts.ts";

export default defineServerModule({
  name: "desk",
  http: registerDeskRoutes,
  models: {
    deskDraft: { label: "工作台落地草稿（想法收进想法库后写：用在哪个部门哪个环节、先拿什么数据试、第一步）", env: "DESK_DRAFT_MODEL", purposes: ["desk_draft"] },
    deskDepartments: { label: "工作台部门复核（Grok 推来的卡片能用在哪些部门、哪个环节）", env: "DESK_DEPARTMENTS_MODEL", purposes: ["desk_departments"] },
    deskDigest: { label: "工作台补写提炼（Grok 没写一句话、标签、前后对比、怎么试的卡片，按它的三段补上）", env: "DESK_DIGEST_MODEL", purposes: ["desk_digest"] },
  },
  queues: [draftQueue as never],
  schedules: [
    { name: "desk.match", cron: "*/5 * * * *", missed: "skip", run: async () => ({ ...(await matchNewCards()), review: await reviewDepartments(), digest: await writeDigests() }) },
    { name: "desk.intake-check", cron: "*/15 * * * *", missed: "skip", run: () => checkIntake() },
  ],
});
