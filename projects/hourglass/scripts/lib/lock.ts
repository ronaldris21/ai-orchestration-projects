// Cross-process lock for pipeline operations that touch shared state (the testing-server sweep now, CLK-2's deploy).
//
// It is a Postgres session advisory lock on the testing server, held on one dedicated connection. Postgres grants it
// to exactly one session at a time. When the holder dies or its connection closes, Postgres releases the lock, so no
// stale lock can be left behind.
//
// Losing the lock stops the holder. If the holding connection closes or errors, or the heartbeat (every 2 s) finds the
// lock gone or gets no answer, the lock's AbortSignal fires and withLock rejects with LockLostError.
// Callers MUST `await lock.assertHeld()` right before every irreversible step (backup, production migrate, container
// swap). It confirms in pg_locks, on the holding session, that this session still owns the lock. It throws
// LockLostError otherwise.
import postgres from "postgres";
import { registerCleanup } from "./cleanup";
import { readEnvFile } from "./env";
import { HOST } from "./proc";

/** The one name production deploys and rollbacks lock under. Only scripts/lib/deploy/pipeline.ts may acquire it. */
export const DEPLOY_LOCK = "deploy";

/** First key of the two-int advisory lock: our namespace ("HG"). The second key is hashtext(name). */
const LOCK_NAMESPACE = 0x4847;
const HEARTBEAT_MS = 2000;
const CHECK_TIMEOUT_MS = 1500;

export type LockHolder = { backendPid: number; applicationName: string; since: string };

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
  override name = "LockBusyError";
}

export class LockLostError extends Error {
  constructor(
    readonly lockName: string,
    readonly reason: string,
  ) {
    super(`lock "${lockName}" was lost: ${reason}`);
  }
  override name = "LockLostError";
}

export type Lock = {
  name: string;
  /** Aborts (reason: LockLostError) the moment the lock is known to be lost. */
  signal: AbortSignal;
  /** Confirms on the holding session that the lock is still ours; throws LockLostError if not. */
  assertHeld: () => Promise<void>;
  release: () => Promise<void>;
};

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

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const t = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} got no answer within ${ms}ms`)), ms);
  });
  return Promise.race([p, t]).finally(() => clearTimeout(timer));
}

/** Takes the named lock or throws LockBusyError. Never waits. */
export async function acquireLock(name: string, opts: { url?: string; heartbeatMs?: number; checkTimeoutMs?: number } = {}): Promise<Lock> {
  const controller = new AbortController();
  let state: "acquiring" | "held" | "lost" | "released" = "acquiring";

  const sql = postgres(opts.url ?? lockServerUrl(), {
    max: 1,
    idle_timeout: 0,
    max_lifetime: null, // the lock lives on this one connection: it must never be recycled
    onnotice: () => {},
    connection: { application_name: `hglock ${name} pid=${process.pid}@${HOST}`.slice(0, 63) },
    onclose: () => lose("the holding connection closed"),
  });

  function lose(reason: string) {
    if (state !== "held") return;
    state = "lost";
    clearInterval(heartbeat);
    unregister();
    const err = new LockLostError(name, reason);
    console.error(`error: ${err.message}`);
    controller.abort(err);
    // Make sure we are not still holding it on a half-alive session: closing the connection releases it.
    void sql.end({ timeout: 0 }).catch(() => {});
  }

  try {
    const [row] = await sql<{ ok: boolean }[]>`select pg_try_advisory_lock(${LOCK_NAMESPACE}, hashtext(${name})) as ok`;
    if (row?.ok !== true) throw new LockBusyError(name, await describeHolder(sql, name));
  } catch (err) {
    state = "released";
    await sql.end({ timeout: 1 });
    throw err;
  }
  state = "held";

  const assertHeld = async () => {
    if (state === "lost") throw controller.signal.reason as LockLostError;
    if (state !== "held") throw new LockLostError(name, "already released");
    let held: boolean;
    try {
      const [row] = await withTimeout(
        sql<{ held: boolean }[]>`
          select exists (
            select 1 from pg_locks
            where locktype = 'advisory' and granted and pid = pg_backend_pid() and objsubid = 2
              and classid = ${LOCK_NAMESPACE}
              and objid::text::bigint = (hashtext(${name})::bigint & 4294967295)
          ) as held`,
        opts.checkTimeoutMs ?? CHECK_TIMEOUT_MS,
        "lock check",
      );
      held = row?.held === true;
    } catch (err) {
      lose(err instanceof Error ? err.message : String(err));
      throw controller.signal.reason as LockLostError;
    }
    if (!held) {
      lose("this session no longer owns the advisory lock");
      throw controller.signal.reason as LockLostError;
    }
  };

  const heartbeat = setInterval(() => void assertHeld().catch(() => {}), opts.heartbeatMs ?? HEARTBEAT_MS);
  heartbeat.unref();

  const release = async () => {
    if (state !== "held") return;
    state = "released";
    clearInterval(heartbeat);
    unregister();
    try {
      await sql`select pg_advisory_unlock(${LOCK_NAMESPACE}, hashtext(${name}))`;
    } finally {
      await sql.end({ timeout: 1 });
    }
  };
  const unregister = registerCleanup(release);
  return { name, signal: controller.signal, assertHeld, release };
}

/**
 * Runs `fn` while holding the named lock and always releases it. If the lock is lost, withLock rejects with
 * LockLostError right away. `fn` cannot be cancelled from outside, so it should pass `lock.signal` to its work and
 * `await lock.assertHeld()` before each irreversible step.
 */
export async function withLock<T>(name: string, fn: (lock: Lock) => Promise<T>, opts?: { url?: string; heartbeatMs?: number; checkTimeoutMs?: number }): Promise<T> {
  const lock = await acquireLock(name, opts);
  const lost = new Promise<never>((_, reject) => {
    lock.signal.addEventListener("abort", () => reject(lock.signal.reason), { once: true });
  });
  lost.catch(() => {}); // observed through the race below
  try {
    return await Promise.race([fn(lock), lost]);
  } finally {
    await lock.release();
  }
}
