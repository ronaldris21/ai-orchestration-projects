import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  accountDeletedLine,
  billingLine,
  consoleLine,
  createReportedSet,
  cspViolationKey,
  cspViolationLine,
  type CspViolation,
  emailLine,
  emailStatusLine,
  emailTickLine,
  type Ids,
  installConsoleWrapper,
  loggerFailureLine,
  purgeLine,
  redactText,
  requestErrorLine,
  sanitizeError,
  secretValues,
  uncaughtLine,
  withIdsTimeout,
  workspaceDeletedLine,
  workspaceOverdueLine,
  workspacePurgeLine,
  workspaceRestoredLine,
} from "./error-log";

const APP = { version: "abc123", env: "test" };
const NOW = new Date("2026-12-06T10:00:00.000Z");
const IDS: Ids = { userId: "u-1", workspaceId: "w-1", idsError: null };
const CANARIES = ["CANARY-desc", "x@canary.test", "CANARYTOKEN", "CANARY-cookie", "CANARY-stack", "CANARY-detail"];

class DrizzleQueryError extends Error {
  query: string;
  params: unknown[];
  constructor(query: string, params: unknown[], cause: Error) {
    super(`Failed query: ${query}\nparams: ${params.join(",")}`);
    this.query = query;
    this.params = params;
    this.cause = cause;
  }
}

function pgError() {
  const e = new Error('duplicate key value violates unique constraint "clients_name_idx"') as Error & Record<string, unknown>;
  e.code = "23505";
  e.constraint_name = "clients_name_idx";
  e.table_name = "clients";
  e.detail = "Key (email)=(x@canary.test) already exists.";
  return e;
}

function canaryError() {
  const err = new DrizzleQueryError('insert into "clients" ("name") values ($1)', ["CANARY-desc", "x@canary.test"], pgError());
  Object.assign(err, { digest: "123456789" });
  err.stack = `DrizzleQueryError: CANARY-stack first line\n    at createClient (/app/.next/server/chunks/a.js:1:2)\n    at async run (/app/.next/server/chunks/b.js:3:4)`;
  return err;
}

const noCanary = (s: string) => {
  for (const c of CANARIES) expect(s).not.toContain(c);
};

describe("sanitizeError", () => {
  it("keeps the constructor name, SQLSTATE, schema identifiers and frames, and nothing else", () => {
    const safe = sanitizeError(canaryError());
    expect(safe).toEqual({
      name: "DrizzleQueryError",
      pgCode: "23505",
      pgConstraint: "clients_name_idx",
      pgTable: "clients",
      frames: ["at createClient (/app/.next/server/chunks/a.js:1:2)", "at async run (/app/.next/server/chunks/b.js:3:4)"],
    });
    noCanary(JSON.stringify(safe));
  });

  it("does not take a frame-looking line out of the message", () => {
    const e = new Error("boom\n    at CANARY-stack (evil.js:1:1)");
    const safe = sanitizeError(e);
    expect(JSON.stringify(safe)).not.toContain("CANARY-stack");
  });

  it("caps frames at 8 and each frame at 300 chars", () => {
    const e = new Error("x");
    e.stack = ["Error: x", ...Array.from({ length: 20 }, (_, i) => `    at f${i} (${"a".repeat(500)})`)].join("\n");
    const safe = sanitizeError(e);
    expect(safe.frames).toHaveLength(8);
    expect(safe.frames.every((f) => f.length <= 300)).toBe(true);
  });

  it("rejects identifiers and codes that are not plain identifiers", () => {
    const e = Object.assign(new Error("x"), { code: "not a code CANARY", constraint_name: "has spaces CANARY", table_name: "ok_table" });
    const safe = sanitizeError(e);
    expect(safe.pgCode).toBeNull();
    expect(safe.pgConstraint).toBeNull();
    expect(safe.pgTable).toBe("ok_table");
  });

  it("finds Postgres fields up to three causes deep and ignores deeper ones", () => {
    const deep = Object.assign(new Error("x"), { code: "42P01" });
    const three = new Error("a", { cause: new Error("b", { cause: new Error("c", { cause: deep }) }) });
    expect(sanitizeError(three).pgCode).toBe("42P01");
    const four = new Error("a", { cause: three });
    expect(sanitizeError(four).pgCode).toBeNull();
  });

  it("handles values that are not Errors without reading them", () => {
    expect(sanitizeError("CANARY-desc").name).toBe("NonError");
    expect(JSON.stringify(sanitizeError({ message: "CANARY-desc" }))).not.toContain("CANARY");
    expect(sanitizeError(null).frames).toEqual([]);
  });
});

describe("requestErrorLine", () => {
  const input = () => ({
    err: canaryError(),
    method: "POST",
    routePath: "/invite/[token]",
    routeType: "action",
    renderSource: undefined,
    ids: IDS,
    now: NOW,
    app: APP,
  });

  it("is one JSON line whose keys are exactly the documented schema", () => {
    const line = requestErrorLine(input());
    expect(line).not.toContain("\n");
    const parsed = JSON.parse(line);
    expect(Object.keys(parsed).sort()).toEqual(
      ["app", "digest", "error", "evt", "idsError", "level", "method", "renderSource", "route", "routeType", "time", "userId", "workspaceId"].sort(),
    );
    expect(Object.keys(parsed.error).sort()).toEqual(["frames", "name", "pgCode", "pgConstraint", "pgTable"]);
    expect(parsed).toMatchObject({
      level: "error",
      evt: "request_error",
      time: "2026-12-06T10:00:00.000Z",
      digest: "123456789",
      method: "POST",
      route: "/invite/[token]",
      routeType: "action",
      renderSource: null,
      userId: "u-1",
      workspaceId: "w-1",
      idsError: null,
      app: APP,
    });
    expect(parsed.error.pgCode).toBe("23505");
  });

  it("holds no canary from the message, params, detail, stack head, path, query or headers", () => {
    const i = { ...input(), request: { path: "/invite/CANARYTOKEN?q=CANARY-desc", headers: { cookie: "s=CANARY-cookie" } } };
    noCanary(requestErrorLine(i));
  });

  it("uses a digest only when it is a plain token", () => {
    const e = Object.assign(new Error("x"), { digest: "CANARY-desc and more" });
    expect(JSON.parse(requestErrorLine({ ...input(), err: e })).digest).toBeNull();
  });

  it("stays at or under 4096 chars by dropping frames first", () => {
    const e = new Error("x");
    e.stack = ["Error: x", ...Array.from({ length: 8 }, () => `    at f (${"a".repeat(280)})`)].join("\n");
    const line = requestErrorLine({ ...input(), err: e, routePath: `/${"r".repeat(190)}` });
    expect(line.length).toBeLessThanOrEqual(4096);
    expect(() => JSON.parse(line)).not.toThrow();
  });

  it("records an ID lookup failure", () => {
    const line = requestErrorLine({ ...input(), ids: { userId: null, workspaceId: null, idsError: "timeout" } });
    expect(JSON.parse(line)).toMatchObject({ userId: null, workspaceId: null, idsError: "timeout" });
  });
});

describe("other lines", () => {
  it("uncaughtLine is one sanitized line", () => {
    const parsed = JSON.parse(uncaughtLine(canaryError(), NOW, APP));
    expect(parsed).toMatchObject({ level: "error", evt: "uncaught", app: APP });
    noCanary(JSON.stringify(parsed));
  });

  it("loggerFailureLine names the failure and nothing else", () => {
    expect(JSON.parse(loggerFailureLine({ digest: "12", route: "/x", now: NOW, app: APP }))).toMatchObject({
      evt: "request_error",
      digest: "12",
      route: "/x",
      error: { name: "LoggerFailure" },
    });
  });
});

describe("redactText", () => {
  const secrets = ["s3cr3t-value-xyz"];
  const cases: [string, string, string][] = [
    ["an email", "user x@canary.test failed", "user [email] failed"],
    ["a bearer token", "sent Bearer abc.def-ghi now", "sent Bearer [redacted] now"],
    ["a JWT", "tok eyJhbGciOi.eyJzdWIiOi.SflKxwRJSM end", "tok [jwt] end"],
    ["a postgres URL", "connect postgres://u:pw@h:5432/db failed", "connect [db-url] failed"],
    ["a postgresql URL", "connect postgresql://u:pw@h/db", "connect [db-url]"],
    ["a long token run", "id AbCdEfGhIjKlMnOpQrStUvWxYz012345 here", "id [redacted] here"],
    ["a query string", "GET /api/x?token=abc&y=1 failed", "GET /api/x?[redacted] failed"],
    ["a literal secret", "oops s3cr3t-value-xyz leaked", "oops [secret] leaked"],
    ["only the first line", "first\nsecond CANARY", "first"],
  ];
  it.each(cases)("replaces %s", (_label, input, expected) => {
    expect(redactText(input, secrets)).toBe(expected);
  });

  it("keeps short plain text and ends a question mark alone", () => {
    expect(redactText("what now?", secrets)).toBe("what now?");
  });

  it("caps at 200 chars", () => {
    expect(redactText("word ".repeat(100), secrets).length).toBeLessThanOrEqual(200);
  });
});

describe("secretValues", () => {
  it.each(["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET"])("collects %s", (name) => {
    expect(secretValues({ [name]: "provider-secret-value" })).toEqual(["provider-secret-value"]);
  });

  it("collects secret-named values and the password of DATABASE_URL, not other variables", () => {
    const got = secretValues({
      BETTER_AUTH_SECRET: "auth-secret-value",
      POSTGRES_PASSWORD: "pg-password-value",
      DATABASE_URL: "postgres://user:db-pass-value@db:5432/app",
      API_KEY: "short",
      PATH: "/usr/bin:/bin",
      APP_ENV: "production",
      EMPTY_TOKEN: "",
    });
    expect(got).toEqual(expect.arrayContaining(["auth-secret-value", "pg-password-value", "db-pass-value", "postgres://user:db-pass-value@db:5432/app"]));
    expect(got).not.toContain("/usr/bin:/bin");
    expect(got).not.toContain("production");
    expect(got).not.toContain("short");
    expect(got).not.toContain("");
  });
});

describe("consoleLine", () => {
  it("redacts string arguments and sanitizes an Error argument", () => {
    const line = consoleLine("error", ["failed for x@canary.test", canaryError()], { secrets: [], now: NOW, app: APP });
    const parsed = JSON.parse(line);
    expect(parsed).toMatchObject({ level: "error", evt: "console", msg: "failed for [email]", app: APP });
    expect(parsed.error.name).toBe("DrizzleQueryError");
    noCanary(line);
  });

  it("ignores object arguments and has null msg and error when there is nothing to say", () => {
    const parsed = JSON.parse(consoleLine("info", [{ customer: "CANARY-desc" }], { secrets: [], now: NOW, app: APP }));
    expect(parsed).toMatchObject({ level: "info", msg: null, error: null });
    expect(JSON.stringify(parsed)).not.toContain("CANARY");
  });

  it("injects a fake auth secret and DB URL into redaction", () => {
    const line = consoleLine("warn", ["boom auth-secret-value postgres://u:pw@h/db"], { secrets: ["auth-secret-value"], now: NOW, app: APP });
    expect(line).not.toContain("auth-secret-value");
    expect(line).not.toContain("u:pw");
  });
});

describe("createReportedSet", () => {
  afterEach(() => vi.useRealTimers());

  it("does not take two errors for one by a digest that many share", () => {
    const set = createReportedSet({ distinct: ["SHARED"] });
    const first = Object.assign(new Error("first"), { digest: "SHARED" });
    set.add(first);
    expect(set.has(first)).toBe(true);
    expect(set.has(Object.assign(new Error("second"), { digest: "SHARED" }))).toBe(false);
  });

  it("remembers an error object, and its cause", () => {
    const set = createReportedSet();
    const inner = new Error("inner");
    const outer = new Error("outer", { cause: inner });
    set.add(outer);
    expect(set.has(outer)).toBe(true);
    expect(set.has(inner)).toBe(true);
    expect(set.has(new Error("other"))).toBe(false);
  });

  it("matches a different error object with the same digest, until the ttl passes", () => {
    vi.useFakeTimers();
    const set = createReportedSet({ ttlMs: 60_000 });
    set.add(Object.assign(new Error("a"), { digest: "d1" }));
    expect(set.has(Object.assign(new Error("b"), { digest: "d1" }))).toBe(true);
    vi.advanceTimersByTime(60_001);
    expect(set.has(Object.assign(new Error("b"), { digest: "d1" }))).toBe(false);
  });

  it("keeps at most `max` digests, dropping the oldest", () => {
    const set = createReportedSet({ max: 2 });
    for (const d of ["d1", "d2", "d3"]) set.add(Object.assign(new Error(d), { digest: d }));
    expect(set.has(Object.assign(new Error("x"), { digest: "d1" }))).toBe(false);
    expect(set.has(Object.assign(new Error("x"), { digest: "d3" }))).toBe(true);
  });
});

describe("withIdsTimeout", () => {
  it("returns the lookup's IDs", async () => {
    await expect(withIdsTimeout(async () => ({ userId: "u", workspaceId: "w" }), 50)).resolves.toEqual({ userId: "u", workspaceId: "w", idsError: null });
  });

  it("gives null IDs and `timeout` for a lookup that never resolves", async () => {
    await expect(withIdsTimeout(() => new Promise(() => {}), 20)).resolves.toEqual({ userId: null, workspaceId: null, idsError: "timeout" });
  });

  it("gives null IDs and `failed` for a lookup that throws", async () => {
    await expect(
      withIdsTimeout(async () => {
        throw new Error("db down CANARY-desc");
      }, 50),
    ).resolves.toEqual({ userId: null, workspaceId: null, idsError: "failed" });
  });
});

describe("installConsoleWrapper", () => {
  let lines: string[];
  let fake: Console;
  let reported: ReturnType<typeof createReportedSet>;
  let exitHandlers: (() => void)[];
  let uninstall: () => void;
  const orig = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    lines = [];
    exitHandlers = [];
    reported = createReportedSet();
    fake = { error: orig, warn: orig, log: orig, info: orig, debug: orig } as unknown as Console;
    uninstall = installConsoleWrapper(fake, {
      write: (l) => lines.push(l),
      reported,
      secrets: [],
      holdMs: 1000,
      now: () => NOW,
      app: APP,
      onExit: (fn) => (exitHandlers.push(fn), () => void exitHandlers.splice(exitHandlers.indexOf(fn), 1)),
    });
  });
  afterEach(() => {
    uninstall();
    vi.useRealTimers();
    orig.mockClear();
  });

  it("writes a call without an Error at once, as a JSON line, and never calls the original", () => {
    fake.log("hello x@canary.test");
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toMatchObject({ evt: "console", level: "info", msg: "hello [email]" });
    expect(orig).not.toHaveBeenCalled();
  });

  it("drops a held Error that onRequestError reported before it was printed", () => {
    const err = canaryError();
    reported.add(err);
    fake.error(err);
    vi.advanceTimersByTime(1500);
    expect(lines).toEqual([]);
  });

  it("drops a held Error that onRequestError reports within the hold", () => {
    const err = canaryError();
    fake.error(err);
    expect(lines).toEqual([]);
    vi.advanceTimersByTime(400);
    reported.add(err);
    vi.advanceTimersByTime(1000);
    expect(lines).toEqual([]);
  });

  it("writes a never-reported Error once, sanitized, after the hold", () => {
    fake.error("⨯", canaryError());
    vi.advanceTimersByTime(1001);
    expect(lines).toHaveLength(1);
    noCanary(lines[0]!);
    expect(JSON.parse(lines[0]!)).toMatchObject({ evt: "console", level: "error", error: { name: "DrizzleQueryError" } });
  });

  it("flushes held Errors on exit, skipping reported ones", () => {
    const kept = canaryError();
    const dropped = new Error("dropped");
    fake.error(kept);
    fake.error(dropped);
    reported.add(dropped);
    for (const h of [...exitHandlers]) h();
    expect(lines).toHaveLength(1);
    vi.advanceTimersByTime(5000);
    expect(lines).toHaveLength(1);
  });

  it("restores the original console methods and the exit handler on uninstall", () => {
    uninstall();
    expect(fake.error).toBe(orig);
    expect(exitHandlers).toHaveLength(0);
    uninstall = () => {};
  });
});

describe("purgeLine", () => {
  const outcome = { deleted: 7, batches: 2, more: false, skipped: null } as const;

  it("carries counts and a sanitized error only", () => {
    const err = new DrizzleQueryError("delete from time_entry_tombstones where description = $1 -- CANARY-desc", ["CANARY-desc", "x@canary.test"], pgError());
    const line = purgeLine({ outcome: null, err, ms: 12, now: NOW, app: APP });
    expect(line).not.toContain("CANARY");
    expect(line).not.toContain("canary.test");
    const parsed = JSON.parse(line) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual(["app", "batches", "deleted", "error", "evt", "level", "more", "ms", "skipped", "time"]);
    expect(parsed).toMatchObject({ evt: "tombstone_purge", level: "error", time: NOW.toISOString(), deleted: null, batches: null, more: null, skipped: null, ms: 12, app: APP });
    expect(parsed.error).toMatchObject({ name: "DrizzleQueryError", pgCode: "23505" });
  });

  it("is info with the counts for a successful tick", () => {
    expect(JSON.parse(purgeLine({ outcome, err: null, ms: 3, now: NOW, app: APP }))).toEqual({
      level: "info",
      evt: "tombstone_purge",
      time: NOW.toISOString(),
      deleted: 7,
      batches: 2,
      more: false,
      skipped: null,
      ms: 3,
      error: null,
      app: APP,
    });
  });

  it("is warn for a lock timeout (55P03) and error for anything else", () => {
    const lockTimeout = Object.assign(new Error("canceling statement due to lock timeout"), { code: "55P03" });
    expect(JSON.parse(purgeLine({ outcome: null, err: lockTimeout, ms: 500, now: NOW, app: APP })).level).toBe("warn");
    expect(JSON.parse(purgeLine({ outcome: null, err: new Error("boom"), ms: 1, now: NOW, app: APP })).level).toBe("error");
  });

  it("stays one line under the size cap", () => {
    expect(purgeLine({ outcome: null, err: new Error("x"), ms: 1, now: NOW, app: APP }).length).toBeLessThanOrEqual(4096);
  });
});

describe("the other lines about a deleted workspace", () => {
  const workspaceId = "3f0c5f0e-5f0e-4f0e-8f0e-3f0c5f0e5f0e";

  it("a deletion is the workspace's id and the time, nothing else", () => {
    expect(JSON.parse(workspaceDeletedLine({ workspaceId, now: NOW, app: APP }))).toEqual({ level: "info", evt: "workspace_deleted", time: NOW.toISOString(), workspaceId, app: APP });
  });

  it("a restore is the same, under its own name", () => {
    expect(JSON.parse(workspaceRestoredLine({ workspaceId, now: NOW, app: APP }))).toEqual({ level: "info", evt: "workspace_restored", time: NOW.toISOString(), workspaceId, app: APP });
  });

  it("the alert is an error with how many are late and the one that waits longest", () => {
    expect(JSON.parse(workspaceOverdueLine({ overdue: 2, workspaceId, now: NOW, app: APP }))).toEqual({ level: "error", evt: "workspace_purge_overdue", time: NOW.toISOString(), overdue: 2, workspaceId, app: APP });
  });
});

describe("workspacePurgeLine", () => {
  const purge = { workspaceId: "3f0c5f0e-5f0e-4f0e-8f0e-3f0c5f0e5f0e", deleted: 1200, done: true };

  it("is the workspace's id, the counts and the time", () => {
    expect(JSON.parse(workspacePurgeLine({ purge, err: null, ms: 3.4, now: NOW, app: APP }))).toEqual({
      level: "info",
      evt: "workspace_purge",
      time: NOW.toISOString(),
      workspaceId: purge.workspaceId,
      deleted: 1200,
      done: true,
      ms: 3,
      error: null,
      app: APP,
    });
  });

  it("names the workspace that failed, with a sanitized error and no message", () => {
    const err = new DrizzleQueryError("delete from time_entries where workspace_id = $1 -- CANARY-desc", ["CANARY-desc", "x@canary.test"], pgError());
    const line = workspacePurgeLine({ purge: { ...purge, done: false }, err, ms: 12, now: NOW, app: APP });
    expect(line).not.toMatch(/canary/i);
    expect(JSON.parse(line)).toMatchObject({ level: "error", workspaceId: purge.workspaceId, deleted: 1200, done: false, error: { name: "DrizzleQueryError", pgCode: "23505" } });
  });

  it("is warn for a lock timeout (55P03), and has no workspace when none was picked yet", () => {
    const lockTimeout = Object.assign(new Error("canceling statement due to lock timeout"), { code: "55P03" });
    expect(JSON.parse(workspacePurgeLine({ purge: null, err: lockTimeout, ms: 500, now: NOW, app: APP }))).toMatchObject({ level: "warn", workspaceId: null, deleted: null, done: null });
  });
});

describe("emailLine", () => {
  const event = { evt: "email_sent", id: "3f0c5f0e-5f0e-4f0e-8f0e-3f0c5f0e5f0e", kind: "reset-password", attempts: 1, code: null, ms: 41.6, now: NOW, app: APP } as const;

  it("is the row's id, the kind, the counts and a code", () => {
    expect(JSON.parse(emailLine(event))).toEqual({ level: "info", evt: "email_sent", time: NOW.toISOString(), id: event.id, kind: "reset-password", attempts: 1, code: null, ms: 42, app: APP });
  });

  it.each([
    ["email_sent", "info"],
    ["email_retry", "warn"],
    ["email_limited", "warn"],
    ["email_failed", "error"],
  ] as const)("%s is %s", (evt, level) => {
    expect(JSON.parse(emailLine({ ...event, evt })).level).toBe(level);
  });

  it("drops an address, a link or a sentence in any field, and fields it does not know", () => {
    for (const text of ["x@canary.test", "https://app.example.com/CANARY", "CANARY said no"]) {
      const line = emailLine({ ...event, id: text, kind: text, code: text, ...{ to: text, subject: text } });
      expect(line).not.toMatch(/canary/i);
      expect(JSON.parse(line)).toMatchObject({ id: null, kind: null, code: null });
    }
  });
});

describe("emailStatusLine", () => {
  const status = { transport: "http", failedLastDay: 0, waitingSeconds: 0, now: NOW, app: APP } as const;

  it("is the transport and two counts, and warn once something is wrong", () => {
    expect(JSON.parse(emailStatusLine(status))).toEqual({ level: "info", evt: "email_status", time: NOW.toISOString(), transport: "http", failedLastDay: 0, waitingSeconds: 0, app: APP });
    expect(JSON.parse(emailStatusLine({ ...status, failedLastDay: 1 })).level).toBe("warn");
    expect(JSON.parse(emailStatusLine({ ...status, waitingSeconds: 121 })).level).toBe("warn");
  });
});

describe("emailTickLine", () => {
  it("is a sanitized error, and warn for a lock timeout", () => {
    const err = new DrizzleQueryError("update email_outbox -- CANARY-desc", ["CANARY-desc", "x@canary.test"], pgError());
    const line = emailTickLine({ err, now: NOW, app: APP });
    expect(line).not.toMatch(/canary/i);
    expect(JSON.parse(line)).toMatchObject({ level: "error", evt: "email_tick", time: NOW.toISOString(), error: { name: "DrizzleQueryError", pgCode: "23505" }, app: APP });
    expect(JSON.parse(emailTickLine({ err: Object.assign(new Error("x"), { code: "55P03" }), now: NOW, app: APP })).level).toBe("warn");
  });
});

describe("accountDeletedLine", () => {
  it("is the person's id and the time, and nothing else about them", () => {
    const person = { userId: "u1", name: "CANARY", email: "canary@example.test" };
    expect(JSON.parse(accountDeletedLine({ ...person, now: NOW, app: APP }))).toEqual({ level: "info", evt: "account_deleted", time: NOW.toISOString(), userId: "u1", app: APP });
  });
});

describe("billingLine", () => {
  const event = { evt: "billing_synced" as const, provider: "test", eventId: "evt_1", subscriptionId: "sub_1", workspaceId: "3f0c5f0e-5f0e-4f0e-8f0e-3f0c5f0e5f0e", status: "past_due", attempts: 2, ms: 31 };

  it("is ids, counts and our own words", () => {
    expect(JSON.parse(billingLine({ event, now: NOW, app: APP }))).toEqual({ level: "info", time: NOW.toISOString(), ...event, code: null, step: null, count: null, app: APP });
  });

  it.each([
    ["billing_retry", "warn"],
    ["billing_unsigned", "warn"],
    ["billing_gave_up", "error"],
    ["billing_unknown_subscription", "error"],
    ["billing_unknown_price", "error"],
    ["billing_failed", "error"],
  ] as const)("%s is %s", (evt, level) => {
    expect(JSON.parse(billingLine({ event: { evt }, now: NOW, app: APP }))).toMatchObject({ evt, level, provider: null, eventId: null, workspaceId: null });
  });

  it("billing_attention has the counts and the age, and no other line has them", () => {
    const counts = { gaveUpLastDay: 2, unassignedLastDay: 0, oldestDueSeconds: 1_200 };
    const line = (evt: "billing_attention" | "billing_synced", more = {}) => JSON.parse(billingLine({ event: { evt, ...more }, now: NOW, app: APP }));
    expect(line("billing_attention", counts)).toMatchObject({ level: "error", ...counts, eventId: null, subscriptionId: null, workspaceId: null });
    expect(line("billing_attention", { code: "internal" })).toMatchObject({ code: "internal", gaveUpLastDay: null, unassignedLastDay: null, oldestDueSeconds: null });
    expect(line("billing_synced", counts)).not.toHaveProperty("gaveUpLastDay");
  });

  it("S27: drops a field that isn't in the list, and a value that is no id or word", () => {
    const text = "No such customer: x@canary.test";
    const words = { provider: text, eventId: text, subscriptionId: text, workspaceId: text, status: text, code: text, step: text };
    const more = { amount: 731_731, customerId: "cus_canary" };
    const line = billingLine({ event: { evt: "billing_retry", ...words, ...more }, now: NOW, app: APP });
    expect(line).not.toMatch(/canary|731731/);
  });
});

describe("cspViolationLine", () => {
  const V: CspViolation = { directive: "script-src-elem", disposition: "enforce", blocked: "inline", host: null, path: "/invite/*", source: "self" };

  it("is one JSON line with exactly the allow-listed keys", () => {
    const line = cspViolationLine({ ...V, dropped: 2, droppedGlobal: 5, now: NOW, app: APP });
    expect(line).not.toContain("\n");
    expect(JSON.parse(line)).toEqual({
      level: "warn",
      evt: "csp_violation",
      time: NOW.toISOString(),
      directive: "script-src-elem",
      disposition: "enforce",
      blocked: "inline",
      host: null,
      path: "/invite/*",
      source: "self",
      dropped: 2,
      droppedGlobal: 5,
      app: APP,
    });
  });

  it("carries nothing but the allow-listed fields: a canary in every other field never reaches the line", () => {
    const hostile = { ...V, "script-sample": "CANARY-sample", referrer: "CANARY-referrer", query: "?token=CANARY-query", token: "CANARY-token" };
    const line = cspViolationLine({ ...hostile, dropped: 0, droppedGlobal: 0, now: NOW, app: APP });
    for (const canary of ["CANARY-sample", "CANARY-referrer", "CANARY-query", "CANARY-token"]) expect(line).not.toContain(canary);
  });

  it("keys the limiter on every logged field of the tuple", () => {
    const base = cspViolationKey(V);
    expect(cspViolationKey({ ...V })).toBe(base);
    for (const change of [{ directive: "script-src" }, { disposition: "report" as const }, { blocked: "eval" as const }, { host: "cdn.example.com" }, { path: "/tracker" }, { source: "extension" as const }]) {
      expect(cspViolationKey({ ...V, ...change })).not.toBe(base);
    }
  });
});
