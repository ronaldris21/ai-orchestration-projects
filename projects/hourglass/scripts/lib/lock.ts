// Cross-process lock for pipeline operations that touch shared state (the testing-server sweep now, CLK-2's deploy).
//
// It is a Postgres session advisory lock on the testing server, held on one dedicated connection. Postgres grants it
// to exactly one session at a time. When the holder dies or its connection closes, Postgres releases the lock, so no
// stale lock can be left behind.
//
// Losing the lock stops the holder. A closed or errored connection, or a heartbeat (every 2 s) that finds the lock
// gone, is a loss at once: the lock's AbortSignal fires and withLock rejects with LockLostError (its `kind` says
// why). A check that gets no answer is "unknown", not lost: its one query is awaited in 3 growing windows (1.5 s,
// 3 s and 5.5 s of the 10 s budget) and is never re-sent while pending. Only a `true` answer proves the lock, so a
// silent loss is noticed within about 22 s (2 x budget + heartbeat, DETECT_BOUND_MS).
// Callers MUST `await lock.assertHeld()` right before every irreversible step (backup, production migrate, container
// swap). It sends its own query and passes only on a `true` answered within a quarter of the budget (2.5 s), so the
// step never starts on a stale answer. It throws LockLostError otherwise.
import postgres from "postgres";
import { registerCleanup } from "./cleanup";
import { readEnvFile } from "./env";
import { HOST } from "./proc";

/** The one name production deploys and rollbacks lock under. Only scripts/lib/deploy/pipeline.ts may acquire it. */
export const DEPLOY_LOCK = "deploy";

/** First key of the two-int advisory lock: our namespace ("HG"). The second key is hashtext(name). */
const LOCK_NAMESPACE = 0x4847;

export const CHECK_BUDGET_MS = 10_000;
export const HEARTBEAT_MS = 2_000;
/** Worst case for a default-config holder to notice a silent loss: a late `true` (one budget), then a query that times out (another), plus a heartbeat. */
export const DETECT_BOUND_MS = 2 * CHECK_BUDGET_MS + HEARTBEAT_MS;
const WINDOW_SHARES = [0.15, 0.3] as const;
const FRESH_SHARE = 0.25;
const UNLOCK_BOUND_MS = 2_000;
const CLOSED_CODES = new Set(["CONNECTION_CLOSED", "CONNECTION_ENDED", "CONNECTION_DESTROYED"]);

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

export type LossKind = "connection-closed" | "check-error" | "not-held" | "timeout-exhausted" | "released";

export class LockLostError extends Error {
  constructor(
    readonly lockName: string,
    readonly kind: LossKind,
    readonly reason: string,
  ) {
    super(`lock "${lockName}" was lost (${kind}): ${reason}`);
  }
  override name = "LockLostError";
}

export type Lock = {
  name: string;
  /** Aborts (reason: LockLostError) the moment the lock is known to be lost. */
  signal: AbortSignal;
  /** Sends a fresh check on the holding session and throws LockLostError unless it answers `true` in time. */
  assertHeld: () => Promise<void>;
  release: () => Promise<void>;
  /** performance.now() when the lock was acquired. */
  acquiredAt: number;
};

/** The holding session. `pgSession` is the real one; unit tests pass fakes through `acquireLockForTest`. */
export type LockSession = {
  tryLock: () => Promise<boolean>;
  holder: () => Promise<LockHolder | null>;
  /** Asks, on the holding session, whether it owns the lock. Rejects on a connection error. */
  isHeld: () => Promise<boolean>;
  unlock: () => Promise<void>;
  end: () => Promise<void>;
};
export type SessionFactory = (name: string, onClose: () => void) => LockSession;

export type LockOptions = {
  url?: string;
  /** Default 2000; integer >= 50. */
  heartbeatMs?: number;
  /** Default CHECK_BUDGET_MS; integer 300..120_000. */
  checkBudgetMs?: number;
  /** Goes into the session's `application_name` after the lock name, so a refused caller can tell holders apart. /^[a-z][a-z0-9-]{0,11}$/. */
  tag?: string;
};

const TAG_PATTERN = /^[a-z][a-z0-9-]{0,11}$/;

/** `hglock <name>[ <tag>] pid=<pid>@<host>`, cut to 63 characters (Postgres NAMEDATALEN - 1). */
export function lockSessionName(name: string, tag?: string, pid = process.pid, host = HOST): string {
  return `hglock ${name}${tag ? ` ${tag}` : ""} pid=${pid}@${host}`.slice(0, 63);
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

/** Who holds the named lock, or null. Only looks: it takes nothing. Rejects when the server gives no answer in time. */
export async function lockHolder(name: string, opts: { url?: string; timeoutMs?: number } = {}): Promise<LockHolder | null> {
  const sql = postgres(opts.url ?? lockServerUrl(), { max: 1, onnotice: () => {} });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const silent = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(`no answer about lock "${name}"`)), opts.timeoutMs ?? CHECK_BUDGET_MS)));
  try {
    return await Promise.race([describeHolder(sql, name), silent]);
  } finally {
    clearTimeout(timer);
    await sql.end({ timeout: 0 });
  }
}

/** The same look at the deploy lock, for a job that stays out of a deploy's way. Only the deploy takes that lock. */
export const deployLockHolder = (): Promise<LockHolder | null> => lockHolder(DEPLOY_LOCK);

export function pgSession(url: string, tag?: string): SessionFactory {
  return (name, onClose) => {
    const sql = postgres(url, {
      max: 1,
      idle_timeout: 0,
      max_lifetime: null, // the lock lives on this one connection: it must never be recycled
      onnotice: () => {},
      connection: { application_name: lockSessionName(name, tag) },
      onclose: () => onClose(),
    });
    return {
      tryLock: async () => {
        const [row] = await sql<{ ok: boolean }[]>`select pg_try_advisory_lock(${LOCK_NAMESPACE}, hashtext(${name})) as ok`;
        return row?.ok === true;
      },
      holder: () => describeHolder(sql, name),
      isHeld: async () => {
        const [row] = await sql<{ held: boolean }[]>`
          select exists (
            select 1 from pg_locks
            where locktype = 'advisory' and granted and pid = pg_backend_pid() and objsubid = 2
              and classid = ${LOCK_NAMESPACE}
              and objid::text::bigint = (hashtext(${name})::bigint & 4294967295)
          ) as held`;
        return row?.held === true;
      },
      unlock: async () => {
        await sql`select pg_advisory_unlock(${LOCK_NAMESPACE}, hashtext(${name}))`;
      },
      end: () => sql.end({ timeout: 0 }),
    };
  };
}

export type Verdict = { held: true } | { held: false; kind: Exclude<LossKind, "released">; detail: string };

/** Lets one full poll phase run, so a close or an answer already in the socket buffer is seen first. */
const yieldToIO = () => new Promise<void>((resolve) => setImmediate(() => setImmediate(resolve)));
const nextImmediate = () => new Promise<void>((resolve) => setImmediate(resolve));

function windowsFor(budgetMs: number): number[] {
  const [a, b] = WINDOW_SHARES.map((share) => Math.round(share * budgetMs)) as [number, number];
  return [a, b, budgetMs - a - b];
}

function classify(err: unknown): Verdict {
  const e = (err ?? {}) as { code?: string; severity?: string; message?: string };
  const detail = e.message ?? String(err);
  const closed = CLOSED_CODES.has(e.code ?? "") || e.severity === "FATAL";
  return { held: false, kind: closed ? "connection-closed" : "check-error", detail };
}

/**
 * Waits for one check's answer in 3 growing windows (15 %, 30 %, 55 % of `budgetMs`) and never re-sends the query. An
 * expired window only calls `onSlow` and keeps waiting on the same query. Only a `true` answer is `held`; a rejection,
 * a `false`, or `stop` aborting (the connection closed) is an immediate loss; all windows expiring is `timeout-exhausted`.
 */
export async function awaitCheck(query: Promise<boolean>, budgetMs: number, stop: AbortSignal, onSlow: (waitedMs: number, nextTry: number) => void): Promise<Verdict> {
  let result: { held: boolean } | { error: unknown } | undefined;
  const answered = query.then(
    (held) => void (result = { held }),
    (error: unknown) => void (result = { error }),
  );
  let onAbort = () => {};
  const stopped = new Promise<void>((resolve) => {
    onAbort = () => resolve();
    if (stop.aborted) resolve();
    else stop.addEventListener("abort", onAbort, { once: true });
  });
  const verdict = (): Verdict | undefined => {
    if (result && "error" in result) return classify(result.error);
    if (result) return result.held ? { held: true } : { held: false, kind: "not-held", detail: "this session no longer owns the advisory lock" };
    if (stop.aborted) return { held: false, kind: "connection-closed", detail: "the holding connection closed" };
    return undefined;
  };
  try {
    const windows = windowsFor(budgetMs);
    let waited = 0;
    for (const [i, ms] of windows.entries()) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([answered, stopped, new Promise<void>((resolve) => (timer = setTimeout(resolve, ms)))]);
      clearTimeout(timer);
      // Timers run before poll: after a stall, the answer may sit in the socket buffer. One check phase lets it settle.
      if (!verdict()) await nextImmediate();
      const done = verdict();
      if (done) return done;
      waited += ms;
      if (i < windows.length - 1) onSlow(waited, i + 2);
    }
    return { held: false, kind: "timeout-exhausted", detail: `lock check got no answer in ${windows.length} tries over ${budgetMs}ms` };
  } finally {
    stop.removeEventListener("abort", onAbort);
  }
}

function validate(opts: LockOptions): { heartbeatMs: number; budgetMs: number } {
  const heartbeatMs = opts.heartbeatMs ?? HEARTBEAT_MS;
  const budgetMs = opts.checkBudgetMs ?? CHECK_BUDGET_MS;
  if (!Number.isInteger(heartbeatMs) || heartbeatMs < 50) throw new TypeError(`heartbeatMs must be an integer >= 50, got ${heartbeatMs}`);
  if (!Number.isInteger(budgetMs) || budgetMs < 300 || budgetMs > 120_000) throw new TypeError(`checkBudgetMs must be an integer from 300 to 120000, got ${budgetMs}`);
  if (opts.tag !== undefined && !TAG_PATTERN.test(opts.tag)) throw new TypeError(`tag must match ${TAG_PATTERN}, got ${JSON.stringify(opts.tag)}`);
  return { heartbeatMs, budgetMs };
}

/** Takes the named lock or throws LockBusyError. Never waits. */
export async function acquireLock(name: string, opts: LockOptions = {}): Promise<Lock> {
  return acquireLockForTest(name, opts, pgSession(opts.url ?? lockServerUrl(), opts.tag));
}

/** Test-only: takes the lock on a fake session. Only this file and *.test.ts files may use it. */
export async function acquireLockForTest(name: string, opts: LockOptions, makeSession: SessionFactory): Promise<Lock> {
  const { heartbeatMs, budgetMs } = validate(opts);
  const freshMs = Math.round(FRESH_SHARE * budgetMs);
  const controller = new AbortController();
  let state: "acquiring" | "held" | "lost" | "released" = "acquiring";
  let inflight: Promise<void> | undefined;
  const warn = (msg: string) => console.error(`warning: lock "${name}" ${msg}`);

  const session = makeSession(name, () => lose("connection-closed", "the holding connection closed"));

  function lose(kind: LossKind, reason: string) {
    if (state !== "held") return;
    state = "lost";
    clearInterval(heartbeat);
    unregister();
    const err = new LockLostError(name, kind, reason);
    console.error(`error: ${err.message}`);
    controller.abort(err);
    // Make sure we are not still holding it on a half-alive session: closing the connection releases it.
    void session.end().catch(() => {});
  }

  try {
    if (!(await session.tryLock())) throw new LockBusyError(name, await session.holder());
  } catch (err) {
    state = "released";
    await session.end().catch(() => {});
    throw err;
  }
  state = "held";
  const acquiredAt = performance.now();

  const stopped = (): Error => (state === "lost" ? (controller.signal.reason as Error) : new LockLostError(name, "released", "the lock was released"));
  const onSlow = (waitedMs: number, nextTry: number) => warn(`check has no answer after ${waitedMs}ms; waiting (try ${nextTry}/3)`);
  const staleDetail = (tookMs: number) => `no answer fresher than ${freshMs}ms within ${budgetMs}ms (last took ${Math.round(tookMs)}ms)`;

  /** A checkpoint needs a `true` answered within `freshMs`; a stale `true` is asked again once it has settled. */
  async function freshVerdict(): Promise<Verdict> {
    const deadline = performance.now() + budgetMs;
    let stale: number | undefined;
    while (state === "held" && deadline - performance.now() > 0) {
      const sent = performance.now();
      const v = await awaitCheck(session.isHeld(), deadline - sent, controller.signal, onSlow);
      const took = performance.now() - sent;
      if (!v.held) return v.kind === "timeout-exhausted" && stale !== undefined ? { ...v, detail: staleDetail(stale) } : v;
      if (took <= freshMs) return v;
      stale = took;
      warn(`answer took ${Math.round(took)}ms (> ${freshMs}ms); asking again`);
    }
    return { held: false, kind: "timeout-exhausted", detail: staleDetail(stale ?? 0) };
  }

  async function conclude(v: Verdict): Promise<void> {
    if (state !== "held") throw stopped();
    if (!v.held) {
      lose(v.kind, v.detail);
      throw controller.signal.reason as Error;
    }
    await yieldToIO();
    if (state !== "held") throw stopped();
  }

  function check(fresh: boolean): Promise<void> {
    const run: Promise<void> = (async () => conclude(fresh ? await freshVerdict() : await awaitCheck(session.isHeld(), budgetMs, controller.signal, onSlow)))().finally(() => {
      if (inflight === run) inflight = undefined;
    });
    inflight = run;
    return run;
  }

  const assertHeld = async () => {
    for (;;) {
      if (state !== "held") throw stopped();
      if (!inflight) break;
      await inflight.catch(() => {});
    }
    return check(true);
  };

  const heartbeat = setInterval(() => {
    if (state === "held" && !inflight) void check(false).catch(() => {});
  }, heartbeatMs);
  heartbeat.unref();

  const release = async () => {
    if (state !== "held") return;
    state = "released";
    clearInterval(heartbeat);
    unregister();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([session.unlock(), new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(`no answer within ${UNLOCK_BOUND_MS}ms`)), UNLOCK_BOUND_MS)))]);
    } catch (err) {
      warn(`unlock failed (${err instanceof Error ? err.message : String(err)}); closing the connection releases it`);
    } finally {
      clearTimeout(timer);
      await session.end().catch(() => {});
    }
  };
  const unregister = registerCleanup(release);
  return { name, signal: controller.signal, assertHeld, release, acquiredAt };
}

/**
 * Runs `fn` while holding the named lock and always releases it. If the lock is lost, withLock rejects with
 * LockLostError right away. `fn` cannot be cancelled from outside, so it should pass `lock.signal` to its work and
 * `await lock.assertHeld()` before each irreversible step.
 */
export async function withLock<T>(name: string, fn: (lock: Lock) => Promise<T>, opts?: LockOptions): Promise<T> {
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
