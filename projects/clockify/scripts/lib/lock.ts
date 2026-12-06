// Cross-process lock for pipeline operations that touch shared state (the testing-server sweep now, CLK-2's deploy).
//
// It is a Postgres session advisory lock on the testing server, held on a dedicated connection. Postgres grants it to
// exactly one session, so there is no takeover race. It is released when we call release(), or when the holding
// process dies and its connection closes, so there are no stale locks to detect.
import postgres from "postgres";
import { registerCleanup } from "./cleanup";
import { readEnvFile } from "./env";
import { HOST } from "./proc";

/** First key of the two-int advisory lock: our namespace ("HG"). The second key is hashtext(name). */
const LOCK_NAMESPACE = 0x4847;

export type LockHolder = { backendPid: number; applicationName: string; since: string };
export type Lock = { name: string; release: () => Promise<void> };

export class LockBusyError extends Error {
  constructor(
    readonly lockName: string,
    readonly holder: LockHolder | null,
  ) {
    super(
      holder
        ? `lock "${lockName}" is held by ${holder.applicationName || "an unnamed session"} (backend ${holder.backendPid}, since ${holder.since})`
        : `lock "${lockName}" is held by another session`,
    );
  }
}

function lockServerUrl(): string {
  const url = readEnvFile("testing").DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL missing from .env.testing");
  return url;
}

async function describeHolder(sql: postgres.Sql, name: string): Promise<LockHolder | null> {
  const [row] = await sql<{ backend_pid: number; application_name: string; since: Date }[]>`
    select a.pid as backend_pid, a.application_name, a.backend_start as since
    from pg_locks l join pg_stat_activity a on a.pid = l.pid
    where l.locktype = 'advisory' and l.granted and l.objsubid = 2
      and l.classid = ${LOCK_NAMESPACE}
      and l.objid::text::bigint = (hashtext(${name})::bigint & 4294967295)
    limit 1`;
  return row ? { backendPid: row.backend_pid, applicationName: row.application_name, since: row.since.toISOString() } : null;
}

/** Takes the named lock or throws LockBusyError. Never waits. */
export async function acquireLock(name: string, opts: { url?: string } = {}): Promise<Lock> {
  const sql = postgres(opts.url ?? lockServerUrl(), {
    max: 1,
    idle_timeout: 0,
    max_lifetime: null, // the lock lives on this one connection: it must never be recycled
    onnotice: () => {},
    connection: { application_name: `hglock ${name} pid=${process.pid}@${HOST}`.slice(0, 63) },
    onclose: () => {
      if (!released) console.error(`warning: connection holding lock "${name}" closed; the lock is no longer held`);
    },
  });
  let released = false;
  let got: boolean;
  try {
    const [row] = await sql<{ ok: boolean }[]>`select pg_try_advisory_lock(${LOCK_NAMESPACE}, hashtext(${name})) as ok`;
    got = row?.ok === true;
    if (!got) throw new LockBusyError(name, await describeHolder(sql, name));
  } catch (err) {
    released = true;
    await sql.end({ timeout: 1 });
    throw err;
  }
  const release = async () => {
    if (released) return;
    released = true;
    unregister();
    try {
      await sql`select pg_advisory_unlock(${LOCK_NAMESPACE}, hashtext(${name}))`;
    } finally {
      await sql.end({ timeout: 1 });
    }
  };
  const unregister = registerCleanup(release);
  return { name, release };
}

/** Runs `fn` while holding the named lock; always releases it. */
export async function withLock<T>(name: string, fn: () => Promise<T>, opts?: { url?: string }): Promise<T> {
  const lock = await acquireLock(name, opts);
  try {
    return await fn();
  } finally {
    await lock.release();
  }
}
