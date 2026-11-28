// 运行记录: the last pushes, newest first, for the back office.
import { sql } from "@aihot/backend/db";

export async function recentRuns(limit = 30) {
  const rows = await sql<{ run_id: string; slot: string; run_date: string; received: number; created: number; duplicates: number; rejected: number; pushes: number; first_at: Date; last_at: Date }[]>`
    SELECT run_id, slot, to_char(run_date, 'YYYY-MM-DD') AS run_date, received, created, duplicates, rejected, pushes, first_at, last_at
    FROM desk_runs ORDER BY first_at DESC LIMIT ${limit}`;
  return rows.map((r) => ({
    runId: r.run_id, slot: r.slot, runDate: r.run_date, received: r.received, created: r.created, duplicates: r.duplicates,
    rejected: r.rejected, pushes: r.pushes, firstAt: r.first_at.toISOString(), lastAt: r.last_at.toISOString(),
  }));
}
