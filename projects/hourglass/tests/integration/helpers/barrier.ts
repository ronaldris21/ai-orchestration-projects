// Barriers for tests that force one ordering of concurrent requests. Each waits for a condition, never for a duration.
import type postgres from "postgres";
import { vi } from "vitest";

function signal() {
  const { promise: fired, resolve: fire } = Promise.withResolvers<void>();
  return { fire, fired };
}

export type Parked = { reached: Promise<void>; release: () => void };

/** Parks the next `password.verify` once it has its answer: after the hash was read, before anything is written. */
export function parkVerify(password: { verify: (data: { hash: string; password: string }) => Promise<boolean> }): Parked {
  const [arrived, gate] = [signal(), signal()];
  const real = password.verify;
  vi.spyOn(password, "verify").mockImplementationOnce(async (data) => {
    const ok = await real(data);
    arrived.fire();
    await gate.fired;
    return ok;
  });
  return { reached: arrived.fired, release: gate.fire };
}

/** Parks the next call of `api[method]` before it starts. */
export function parkCall<K extends string>(api: Record<K, (...args: never[]) => Promise<unknown>>, method: K): Parked {
  const [arrived, gate] = [signal(), signal()];
  const target = api as Record<string, (...args: unknown[]) => Promise<unknown>>;
  const real = target[method]!;
  vi.spyOn(target, method).mockImplementationOnce(async (...args) => {
    arrived.fire();
    await gate.fired;
    return real(...args);
  });
  return { reached: arrived.fired, release: gate.fire };
}

/** Locks one row on its own connection until `release`, so the next statement that needs the row stops there. */
export async function holdRow(sql: postgres.Sql, table: "account" | "session", id: string) {
  const conn = await sql.reserve();
  await conn`begin`;
  const [row] = await conn<{ pid: number }[]>`select pg_backend_pid() as pid from ${conn(table)} where id = ${id} for update`;
  if (!row) throw new Error(`no ${table} row ${id}`);
  return {
    pid: row.pid,
    release: async () => {
      await conn`rollback`;
      conn.release();
    },
  };
}

const GIVE_UP_MS = 15_000;

/** Polls until at least `count` backends wait on `pid`, directly or through each other, and returns their pids. */
export async function untilBlockedBy(sql: postgres.Sql, pid: number, count: number): Promise<number[]> {
  const deadline = Date.now() + GIVE_UP_MS;
  while (Date.now() < deadline) {
    const rows = await sql<{ pid: number }[]>`
      with recursive waiting(pid) as (
        select pid from pg_stat_activity where datname = current_database() and ${pid}::int = any(pg_blocking_pids(pid))
        union
        select a.pid from pg_stat_activity a join waiting w on w.pid = any(pg_blocking_pids(a.pid)) where a.datname = current_database()
      ) select pid from waiting`;
    if (rows.length >= count) return rows.map((r) => r.pid);
  }
  throw new Error(`fewer than ${count} backends waited on ${pid} within ${GIVE_UP_MS} ms`);
}

/**
 * Runs `hold` in an open transaction, starts `change`, and once the change waits for that transaction runs
 * `whileWaiting`, then commits. `whileWaiting` may use the holder's transaction. The change is kept outside the
 * callback: returned from it, it would wait for itself.
 */
export async function whileHeld<T>(
  sql: postgres.Sql,
  hold: (tx: postgres.TransactionSql) => Promise<unknown>,
  change: () => Promise<T>,
  whileWaiting?: (changePid: number, holder: postgres.TransactionSql) => Promise<void>,
): Promise<T> {
  let pending: Promise<T> | undefined;
  await sql.begin(async (holder) => {
    await hold(holder);
    const [me] = await holder<{ pid: number }[]>`select pg_backend_pid() as pid`;
    pending = change();
    pending.catch(() => {}); // awaited below
    const [changePid] = await untilBlockedBy(sql, me!.pid, 1);
    await whileWaiting?.(changePid!, holder);
  });
  return pending!;
}
