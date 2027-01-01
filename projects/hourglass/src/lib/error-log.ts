// The format of every server log line (CLK-71, contract in docs/operations.md → "Logs").
//
// A line is built from an allowlist of fields. No free text taken from an error object reaches a line: not `message`,
// `detail`, `query`, `params`, `cause.message` and not the first line of `stack`. drizzle-orm's DrizzleQueryError
// message embeds every bound value, and Postgres messages carry the offending input, so a customer's text can sit in
// any of them. What is kept: the constructor name, the digest, the Postgres SQLSTATE with the schema identifiers
// (constraint, table), and a few stack frames. Plain strings that libraries print go through `redactText`.
//
// Pure: no `server-only`, no I/O, so unit tests and instrumentation.ts can import it.

export type SafeError = { name: string; pgCode: string | null; pgConstraint: string | null; pgTable: string | null; frames: string[] };
export type Ids = { userId: string | null; workspaceId: string | null; idsError: "timeout" | "failed" | null };
export type AppInfo = { version: string; env: string };
export type RequestErrorInput = {
  err: unknown;
  method: string;
  routePath: string;
  routeType: string;
  renderSource?: string;
  ids: Ids;
  now: Date;
  app: AppInfo;
};

const MAX_LINE = 4096;
const MAX_FRAMES = 8;
const MAX_FRAME = 300;
const MAX_CAUSE_DEPTH = 3;
const MAX_MSG = 200;
const SQLSTATE = /^[0-9A-Z]{5}$/;
const IDENTIFIER = /^[A-Za-z0-9_]{1,63}$/;
const TOKEN = /^[A-Za-z0-9_-]{1,64}$/;
const CONSTRUCTOR = /^[A-Za-z0-9_$]{1,64}$/;

function field(e: unknown, key: string): unknown {
  return e !== null && typeof e === "object" ? (e as Record<string, unknown>)[key] : undefined;
}

function matching(v: unknown, re: RegExp): string | null {
  return typeof v === "string" && re.test(v) ? v : null;
}

/** `e` and its causes, at most MAX_CAUSE_DEPTH levels down. */
function chain(e: unknown): unknown[] {
  const out: unknown[] = [];
  for (let cur = e, i = 0; cur !== null && typeof cur === "object" && i <= MAX_CAUSE_DEPTH; cur = field(cur, "cause"), i++) out.push(cur);
  return out;
}

function firstMatch(errors: unknown[], key: string, re: RegExp): string | null {
  for (const e of errors) {
    const v = matching(field(e, key), re);
    if (v) return v;
  }
  return null;
}

/** Stack frames only. The message is cut out of the stack first, so a message line that looks like a frame can't pass. */
function framesOf(e: unknown): string[] {
  const raw = field(e, "stack");
  if (typeof raw !== "string") return [];
  let stack = raw;
  const message = field(e, "message");
  if (typeof message === "string" && message) stack = stack.split(message).join("");
  return stack
    .split("\n")
    .filter((l) => /^\s*at\s/.test(l))
    .slice(0, MAX_FRAMES)
    .map((l) => l.trim().slice(0, MAX_FRAME));
}

/** Never reads `message`, `detail`, `query` or `params`. */
export function sanitizeError(e: unknown): SafeError {
  if (!(e instanceof Error)) return { name: "NonError", pgCode: null, pgConstraint: null, pgTable: null, frames: [] };
  const errors = chain(e);
  return {
    name: matching(e.constructor?.name, CONSTRUCTOR) ?? "Error",
    pgCode: firstMatch(errors, "code", SQLSTATE),
    pgConstraint: firstMatch(errors, "constraint_name", IDENTIFIER),
    pgTable: firstMatch(errors, "table_name", IDENTIFIER),
    frames: framesOf(e),
  };
}

function digestOf(e: unknown): string | null {
  return matching(field(e, "digest"), TOKEN);
}

/** Trims frames first, then `msg`, until the serialized line fits. */
function fit(line: { error?: { frames: string[] } | null; msg?: string | null } & Record<string, unknown>): string {
  let out = JSON.stringify(line);
  while (out.length > MAX_LINE && line.error && line.error.frames.length > 0) {
    line.error.frames.pop();
    out = JSON.stringify(line);
  }
  while (out.length > MAX_LINE && line.msg) {
    line.msg = line.msg.slice(0, Math.floor(line.msg.length / 2));
    out = JSON.stringify(line);
  }
  return out;
}

/** The line for one error that Next reports through `onRequestError`. One line, no trailing newline, ≤ 4096 chars. */
export function requestErrorLine(i: RequestErrorInput): string {
  return fit({
    level: "error",
    evt: "request_error",
    time: i.now.toISOString(),
    digest: digestOf(i.err),
    method: matching(i.method, /^[A-Z]{1,10}$/) ?? "UNKNOWN",
    route: i.routePath.slice(0, 200),
    routeType: matching(i.routeType, /^[a-z-]{1,40}$/),
    renderSource: matching(i.renderSource, /^[a-z-]{1,40}$/),
    userId: i.ids.userId,
    workspaceId: i.ids.workspaceId,
    idsError: i.ids.idsError,
    error: sanitizeError(i.err),
    app: i.app,
  });
}

/** What `onRequestError` writes when building the real line failed. It carries nothing from the error. */
export function loggerFailureLine(i: { digest: string | null; route: string; now: Date; app: AppInfo }): string {
  return JSON.stringify({
    level: "error",
    evt: "request_error",
    time: i.now.toISOString(),
    digest: matching(i.digest, TOKEN),
    route: i.route.slice(0, 200),
    error: { name: "LoggerFailure" },
    app: i.app,
  });
}

export function uncaughtLine(err: unknown, now: Date, app: AppInfo): string {
  return fit({ level: "error", evt: "uncaught", time: now.toISOString(), error: sanitizeError(err), app });
}

/** A part of signing in that the product has and this environment has no settings for (CLK-468). Names of settings, never a value. */
export function signInOffLine({ part, missing, now, app }: { part: string; missing: readonly string[]; now: Date; app: AppInfo }): string {
  return fit({ level: "warn", evt: "sign_in_off", time: now.toISOString(), part: matching(part, TOKEN), missing: missing.filter((name) => matching(name, TOKEN)), app });
}

export type PurgeLineInput = {
  outcome: { deleted: number; batches: number; more: boolean; skipped: "busy" | null } | null;
  err: unknown;
  ms: number;
  now: Date;
  app: AppInfo;
};

const NO_COUNTS = { deleted: null, batches: null, more: null, skipped: null };

function countsOf(o: PurgeLineInput["outcome"]) {
  return o ? { deleted: o.deleted, batches: o.batches, more: o.more, skipped: o.skipped } : NO_COUNTS;
}

/** `warn` is a lock timeout (SQLSTATE 55P03): the next tick tries again. */
function failureLevel(err: unknown): "warn" | "error" {
  return firstMatch(chain(err), "code", SQLSTATE) === "55P03" ? "warn" : "error";
}

/** One scheduled tombstone purge tick (CLK-144): counts and a sanitized error. */
export function purgeLine(i: PurgeLineInput): string {
  const { outcome } = i;
  return fit({
    level: outcome ? "info" : failureLevel(i.err),
    evt: "tombstone_purge",
    time: i.now.toISOString(),
    ...countsOf(outcome),
    ms: Math.max(0, Math.round(i.ms)),
    error: outcome ? null : sanitizeError(i.err),
    app: i.app,
  });
}

export type WorkspacePurgeLineInput = {
  /** How far it got, also when it failed. Null when it failed before a workspace was picked. */
  purge: { workspaceId: string; deleted: number; done: boolean } | null;
  /** Null when it did not fail. */
  err: unknown;
  ms: number;
  now: Date;
  app: AppInfo;
};

/** One run of the workspace purge (CLK-444): which workspace, how many rows and a sanitized error, never a name. */
export function workspacePurgeLine({ purge, err, ms, now, app }: WorkspacePurgeLineInput): string {
  return fit({
    level: err === null ? "info" : failureLevel(err),
    evt: "workspace_purge",
    time: now.toISOString(),
    workspaceId: purge?.workspaceId ?? null,
    deleted: purge?.deleted ?? null,
    done: purge?.done ?? null,
    ms: Math.max(0, Math.round(ms)),
    error: err === null ? null : sanitizeError(err),
    app,
  });
}

/** The owner deleted a workspace (CLK-445): its id, and nothing about who or what. */
export function workspaceDeletedLine({ workspaceId, now, app }: { workspaceId: string; now: Date; app: AppInfo }): string {
  return fit({ level: "info", evt: "workspace_deleted", time: now.toISOString(), workspaceId, app });
}

/** The owner restored it before its date (CLK-446). After a restore from a backup, this says not to delete it again. */
export function workspaceRestoredLine({ workspaceId, now, app }: { workspaceId: string; now: Date; app: AppInfo }): string {
  return fit({ level: "info", evt: "workspace_restored", time: now.toISOString(), workspaceId, app });
}

/** The alert that the purge keeps failing: how many workspaces are hours past their date, and the one that waits longest. */
export function workspaceOverdueLine({ overdue, workspaceId, now, app }: { overdue: number; workspaceId: string; now: Date; app: AppInfo }): string {
  return fit({ level: "error", evt: "workspace_purge_overdue", time: now.toISOString(), overdue, workspaceId, app });
}

const EMAIL_LEVEL = { email_sent: "info", email_retry: "warn", email_limited: "warn", email_failed: "error" } as const;
export type EmailLineInput = {
  evt: keyof typeof EMAIL_LEVEL;
  id: string | null;
  kind: string;
  attempts: number;
  code: string | null;
  ms: number;
  now: Date;
  app: AppInfo;
};

/** One thing that happened to a message (CLK-452): its row id, its kind and a code of our own, never an address or a word of it. */
export function emailLine({ evt, id, kind, attempts, code, ms, now, app }: EmailLineInput): string {
  return fit({
    level: EMAIL_LEVEL[evt],
    evt,
    time: now.toISOString(),
    id: matching(id, /^[0-9a-f-]{36}$/),
    kind: matching(kind, /^[a-z][a-z0-9-]{0,39}$/),
    attempts,
    code: matching(code, /^[a-z0-9-]{1,40}$/),
    ms: Math.max(0, Math.round(ms)),
    app,
  });
}

/** How email goes (CLK-452). `/api/health` is public and says only whether it is all right, so `pnpm pipeline status` reads this. */
export function emailStatusLine(i: { transport: "off" | "mailbox" | "http"; failedLastDay: number; waitingSeconds: number; now: Date; app: AppInfo }): string {
  const { transport, failedLastDay, waitingSeconds, now, app } = i;
  return fit({ level: failedLastDay > 0 || waitingSeconds > 0 ? "warn" : "info", evt: "email_status", time: now.toISOString(), transport, failedLastDay, waitingSeconds, app });
}

/** A round of the email worker that failed as a whole, for example because the database is away. */
export function emailTickLine({ err, now, app }: { err: unknown; now: Date; app: AppInfo }): string {
  return fit({ level: failureLevel(err), evt: "email_tick", time: now.toISOString(), error: sanitizeError(err), app });
}

/** A person deleted their account (CLK-447): their random id, never a name or an address. */
export function accountDeletedLine({ userId, now, app }: { userId: string; now: Date; app: AppInfo }): string {
  return fit({ level: "info", evt: "account_deleted", time: now.toISOString(), userId, app });
}

const BILLING_LEVEL = {
  billing_synced: "info",
  billing_retry: "warn",
  billing_unsigned: "warn",
  billing_gave_up: "error",
  billing_unknown_subscription: "error",
  billing_unknown_price: "error",
  billing_failed: "error",
  billing_attention: "error",
} as const;
const BILLING_ID = /^[\w-]{1,255}$/;
const OUR_WORD = /^[A-Za-z0-9_-]{1,40}$/;

export type BillingLineInput = {
  event: {
    evt: keyof typeof BILLING_LEVEL;
    provider?: string;
    eventId?: string;
    subscriptionId?: string;
    workspaceId?: string | null;
    status?: string;
    attempts?: number;
    code?: string;
    step?: string;
    count?: number;
    ms?: number;
    gaveUpLastDay?: number;
    unassignedLastDay?: number;
    oldestDueSeconds?: number | null;
  };
  now: Date;
  app: AppInfo;
};

/** What happened in billing (CLK-457): ids, counts and our own words. Never an amount, a customer, an address or the provider's text. */
export function billingLine({ event: e, now, app }: BillingLineInput): string {
  return fit({
    level: BILLING_LEVEL[e.evt],
    evt: e.evt,
    time: now.toISOString(),
    provider: matching(e.provider, OUR_WORD),
    eventId: matching(e.eventId, BILLING_ID),
    subscriptionId: matching(e.subscriptionId, BILLING_ID),
    workspaceId: matching(e.workspaceId, BILLING_ID),
    status: matching(e.status, OUR_WORD),
    attempts: e.attempts ?? null,
    code: matching(e.code, OUR_WORD),
    step: matching(e.step, OUR_WORD),
    count: e.count ?? null,
    ms: e.ms ?? null,
    ...(e.evt === "billing_attention" && {
      gaveUpLastDay: e.gaveUpLastDay ?? null,
      unassignedLastDay: e.unassignedLastDay ?? null,
      oldestDueSeconds: e.oldestDueSeconds ?? null,
    }),
    app,
  });
}

export type BlockedClass = "inline" | "eval" | "self" | "other-origin" | "extension" | "data" | "blob" | "none" | "other";
export type CspViolation = {
  directive: string;
  disposition: "enforce" | "report" | "unknown";
  blocked: BlockedClass;
  host: string | null;
  path: string;
  source: BlockedClass;
};

/** The limiter key: every logged field of the tuple, joined with "|". */
export function cspViolationKey(v: CspViolation): string {
  return [v.directive, v.disposition, v.blocked, v.source, v.host ?? "", v.path].join("|");
}

/**
 * One CSP violation report (CLK-168) as a log line. `dropped` is the repeats of this exact tuple since its last line,
 * `droppedGlobal` the cumulative count of reports the overall cap refused since boot. Every field is an enum, a
 * validated host or a path template, so no report text reaches the line.
 */
export function cspViolationLine(v: CspViolation & { dropped: number; droppedGlobal: number; now: Date; app: AppInfo }): string {
  return fit({
    level: "warn",
    evt: "csp_violation",
    time: v.now.toISOString(),
    directive: v.directive,
    disposition: v.disposition,
    blocked: v.blocked,
    host: v.host,
    path: v.path,
    source: v.source,
    dropped: v.dropped,
    droppedGlobal: v.droppedGlobal,
    app: v.app,
  });
}

const SECRET_NAME = /SECRET|PASSWORD|TOKEN|KEY|DATABASE_URL/;
const MIN_SECRET = 6;

/** Values of secret-looking environment variables, plus the password part of DATABASE_URL. */
export function secretValues(env: Readonly<Record<string, string | undefined>>): string[] {
  const out = new Set<string>();
  for (const [name, value] of Object.entries(env)) {
    if (!value || !SECRET_NAME.test(name)) continue;
    if (value.length >= MIN_SECRET) out.add(value);
    if (name === "DATABASE_URL") {
      try {
        const password = decodeURIComponent(new URL(value).password);
        if (password.length >= MIN_SECRET) out.add(password);
      } catch {
        // not a URL: the whole value is already in the set
      }
    }
  }
  return [...out];
}

/** For strings that libraries print. First line only, secrets, URLs, emails and token-like runs replaced, ≤ 200 chars. */
export function redactText(s: string, secrets: readonly string[]): string {
  let t = s.split(/\r?\n/, 1)[0] ?? "";
  for (const secret of [...secrets].sort((a, b) => b.length - a.length)) if (secret) t = t.split(secret).join("[secret]");
  t = t
    .replace(/postgres(?:ql)?:\/\/\S+/gi, "[db-url]")
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, "[email]")
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, "[jwt]")
    .replace(/\?\S+/g, "?[redacted]")
    .replace(/[A-Za-z0-9_\-+/=]{24,}/g, "[redacted]");
  return t.slice(0, MAX_MSG);
}

type ConsoleLevel = "error" | "warn" | "info" | "debug";

/** The line for a call to console.*. String arguments are redacted, an Error argument is sanitized, the rest is dropped. */
export function consoleLine(level: ConsoleLevel, args: readonly unknown[], ctx: { secrets: readonly string[]; now: Date; app: AppInfo }): string {
  const strings = args.filter((a): a is string => typeof a === "string").map((a) => redactText(a, ctx.secrets));
  const err = args.find((a) => a instanceof Error);
  return fit({
    level,
    evt: "console",
    time: ctx.now.toISOString(),
    msg: strings.length ? strings.join(" ").slice(0, MAX_MSG) : null,
    error: err ? sanitizeError(err) : null,
    app: ctx.app,
  });
}

/** Which errors `onRequestError` has already written, by object (and its causes) and by digest. */
export function createReportedSet(opts: { max?: number; ttlMs?: number; distinct?: readonly string[] } = {}): { add(err: unknown): void; has(err: unknown): boolean } {
  const max = opts.max ?? 500;
  const ttlMs = opts.ttlMs ?? 60_000;
  const seen = new WeakSet<object>();
  const digests = new Map<string, number>();
  const fresh = (digest: string | null) => {
    if (!digest) return false;
    const at = digests.get(digest);
    if (at === undefined) return false;
    if (Date.now() - at > ttlMs) {
      digests.delete(digest);
      return false;
    }
    return true;
  };
  return {
    add(err) {
      for (const e of chain(err)) seen.add(e as object);
      const digest = digestOf(err);
      // A `distinct` digest is one many errors share, so it says nothing about which was reported.
      if (!digest || opts.distinct?.includes(digest)) return;
      digests.delete(digest);
      digests.set(digest, Date.now());
      while (digests.size > max) digests.delete(digests.keys().next().value as string);
    },
    has(err) {
      return chain(err).some((e) => seen.has(e as object)) || fresh(digestOf(err));
    },
  };
}

/** Runs the ID lookup against a deadline. A database that is down can't hang or recurse the error path. */
export async function withIdsTimeout(lookup: () => Promise<{ userId: string | null; workspaceId: string | null }>, timeoutMs: number): Promise<Ids> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), timeoutMs);
  });
  const pending = lookup();
  pending.catch(() => {});
  try {
    const got = await Promise.race([pending, deadline]);
    return got === "timeout" ? { userId: null, workspaceId: null, idsError: "timeout" } : { ...got, idsError: null };
  } catch {
    return { userId: null, workspaceId: null, idsError: "failed" };
  } finally {
    clearTimeout(timer);
  }
}

export type ConsoleWrapperDeps = {
  write: (line: string) => void;
  reported: ReturnType<typeof createReportedSet>;
  secrets: readonly string[];
  holdMs?: number;
  now?: () => Date;
  app: AppInfo;
  onExit: (fn: () => void) => () => void;
};

const METHODS = ["error", "warn", "log", "info", "debug"] as const;
const LEVEL: Record<(typeof METHODS)[number], ConsoleLevel> = { error: "error", warn: "warn", log: "info", info: "info", debug: "debug" };

/**
 * Replaces console.error/warn/log/info/debug so everything Next and libraries print becomes a JSON line. A call that
 * carries an Error is held for `holdMs` and dropped when `onRequestError` reported that error (before or during the
 * hold), because that error already has its own line. A held call is written on exit. Returns the uninstall function.
 */
export function installConsoleWrapper(c: Console, deps: ConsoleWrapperDeps): () => void {
  const holdMs = deps.holdMs ?? 1000;
  const now = deps.now ?? (() => new Date());
  const original = METHODS.map((m) => [m, c[m]] as const);
  const held = new Set<{ err: unknown; emit: () => void; timer: ReturnType<typeof setTimeout> }>();

  const settle = (entry: { err: unknown; emit: () => void; timer: ReturnType<typeof setTimeout> }) => {
    held.delete(entry);
    clearTimeout(entry.timer);
    if (!deps.reported.has(entry.err)) entry.emit();
  };

  for (const m of METHODS) {
    c[m] = (...args: unknown[]) => {
      try {
        const emit = () => deps.write(consoleLine(LEVEL[m], args, { secrets: deps.secrets, now: now(), app: deps.app }));
        const err = args.find((a) => a instanceof Error);
        if (!err) return emit();
        const entry = { err, emit, timer: setTimeout(() => settle(entry), holdMs) };
        entry.timer.unref?.();
        held.add(entry);
      } catch {
        // logging must never break the caller
      }
    };
  }
  const flush = () => {
    for (const entry of [...held]) settle(entry);
  };
  const offExit = deps.onExit(flush);
  return () => {
    for (const [m, fn] of original) c[m] = fn;
    offExit();
    for (const entry of held) clearTimeout(entry.timer);
    held.clear();
  };
}
