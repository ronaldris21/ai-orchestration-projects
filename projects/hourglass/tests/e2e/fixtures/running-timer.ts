import type postgres from "postgres";

/**
 * How long the person's timer has been running, by the server's clock. Poll it instead of sleeping: a timer stopped
 * under a second is discarded, so a test that wants an entry waits for 1 here (CLK-91).
 */
export async function serverElapsedSeconds(db: postgres.Sql, userId: string): Promise<number> {
  const [row] = await db<{ seconds: number }[]>`
    select extract(epoch from clock_timestamp() - started_at)::float8 as seconds
    from time_entries where user_id = ${userId} and ended_at is null`;
  if (!row) throw new Error("no running timer on the server");
  return row.seconds;
}
