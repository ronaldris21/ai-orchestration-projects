// The deploy's regression step, with fakes for every side effect. The URLs in the guard cases only ever go to fakes: no
// connection is made, so the production port in them is data for the parser, never a target (CLK-102 rev 4, F3).
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { inspect } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { REFUSED_URLS } from "../../../tests/unit/helpers/db-target-urls";
import { registerSecret } from "../env";
import { forbiddenEnvNames } from "../release-env";
import type { RunResult } from "./exec";
import {
  PROD_RUNNER_USER,
  REGRESSION_ENV_ALLOW,
  RegressionFailedError,
  RegressionRefusedError,
  connectionExhausted,
  failureText,
  regressionCommand,
  regressionLine,
  regressionTest,
  summarizeReport,
} from "./regression";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const CI = "ci_1733500000000_abc123";
const TESTING_URL = "postgres://u:p@localhost:54322/hourglass_test";
const DB_URL = `postgres://u:p@localhost:54322/${CI}`;
const ROLE = `${CI}_app`;
const PASSWORD = "canary".repeat(6);

type Status = "expected" | "unexpected" | "skipped";
const spec = (file: string, line: number, title: string, status: Status, message?: string, project = "desktop") => ({
  title,
  file,
  line,
  column: 1,
  tests: [
    {
      projectName: project,
      status,
      results: [{ status: status === "expected" ? "passed" : status === "skipped" ? "skipped" : "failed", ...(message ? { error: { message }, errors: [{ message }] } : {}) }],
    },
  ],
});
const report = (specs: unknown[], extra: Record<string, unknown> = {}) => ({ suites: [{ title: "x", file: "x", specs: [], suites: [{ title: "y", file: "y", specs, suites: [] }] }], errors: [], ...extra });
const green = report([spec("a.spec.ts", 3, "one", "expected"), spec("b.spec.ts", 9, "two", "expected"), spec("c.spec.ts", 1, "three", "skipped")]);

describe("summarizeReport", () => {
  it("counts passed, failed and skipped over nested suites, and lists failing tests as file:line › title [project]", () => {
    const s = summarizeReport(report([spec("a.spec.ts", 3, "one", "expected"), spec("b.spec.ts", 9, "two it", "unexpected", "boom"), spec("c.spec.ts", 1, "three", "skipped")]));
    expect(s).toMatchObject({ ok: false, passed: 1, failed: 1, skipped: 1, failing: ["b.spec.ts:9 › two it [desktop]"], outOfConnections: 0 });
  });
  it("shortens the long relative path Playwright reports for the export to tests/e2e/<spec>", () => {
    const s = summarizeReport(report([spec("../../../../private/var/folders/x/T/hourglass-deploy-1/src/tests/e2e/auth.spec.ts", 12, "login", "unexpected", "x")]));
    expect(s.failing).toEqual(["tests/e2e/auth.spec.ts:12 › login [desktop]"]);
  });
  it("is ok only with at least one pass, no failure and no top-level error", () => {
    expect(summarizeReport(green).ok).toBe(true);
    expect(summarizeReport(report([spec("a.spec.ts", 1, "s", "skipped")])).ok).toBe(false);
    expect(summarizeReport(report([])).ok).toBe(false);
    expect(summarizeReport({ ...green, errors: [{ message: "Timed out waiting 600s for the entire test run" }] }).ok).toBe(false);
  });
  it("a test that was interrupted or timed out is not a pass", () => {
    const interrupted = report([spec("a.spec.ts", 1, "x", "expected"), { ...spec("b.spec.ts", 1, "y", "unexpected"), tests: [{ projectName: "desktop", status: "unexpected", results: [{ status: "interrupted" }] }] }]);
    expect(summarizeReport(interrupted).ok).toBe(false);
  });
  it("caps the failing list at 5 while counting every failure", () => {
    const many = report(Array.from({ length: 8 }, (_, i) => spec("a.spec.ts", i + 1, `t${i}`, "unexpected", "x")));
    const s = summarizeReport(many);
    expect(s.failed).toBe(8);
    expect(s.failing).toHaveLength(5);
  });
  it("a run cut short says so and does not claim that no test passed", () => {
    const s = summarizeReport({ ...report([spec("a.spec.ts", 1, "x", "expected")]), errors: [{ message: "Timed out waiting 600s for the tests to run" }] });
    expect(s.ok).toBe(false);
    const text = failureText(s, 601, "/tmp/art");
    expect(text).toContain("cut short");
    expect(text).toContain("1 passed");
    expect(text).not.toContain("no test passed");
  });
  it("returns not-ok for something that is not a report", () => {
    expect(summarizeReport(null).ok).toBe(false);
    expect(summarizeReport("nope").ok).toBe(false);
  });
});

describe("db-test out of connections is named, not blamed on a spec (rev 4 F2)", () => {
  const pg = "PostgresError: sorry, too many clients already\n  code: '53300'";
  it("connectionExhausted matches the three Postgres wordings and nothing ordinary", () => {
    for (const t of [pg, "FATAL 53300", "too many clients already", "remaining connection slots are reserved for roles with the SUPERUSER attribute"]) expect(connectionExhausted(t)).toBe(true);
    for (const t of ["expect(received).toBe(expected)", "Timeout 5000ms exceeded", "port 53301 refused", ""]) expect(connectionExhausted(t)).toBe(false);
  });
  it("reads each failing test's error text, so an out-of-connections failure is attributed", () => {
    const s = summarizeReport(report([spec("a.spec.ts", 3, "one", "unexpected", pg)]));
    expect(s.outOfConnections).toBe(1);
  });
  it("an ordinary assertion failure is 0 and keeps the plain text, first file:line first", () => {
    const s = summarizeReport(report([spec("a.spec.ts", 3, "one", "unexpected", "Expected: 1 Received: 2")]));
    expect(s.outOfConnections).toBe(0);
    const text = failureText(s, 12, "/tmp/art");
    expect(text.startsWith("a.spec.ts:3")).toBe(true);
    expect(text).not.toContain("out of connections");
  });
  it("starts the message with db-test out of connections (53300), not a product failure, and says how many other failures there are", () => {
    const s = summarizeReport(report([spec("a.spec.ts", 3, "one", "unexpected", pg), spec("b.spec.ts", 4, "two", "unexpected", "Expected: 1")]));
    const text = failureText(s, 12, "/tmp/art");
    expect(text.startsWith("db-test out of connections (53300), not a product failure (1 of 2 failing tests): a.spec.ts:3")).toBe(true);
    expect(text).toContain("; 1 other failures are separate");
    expect(text.indexOf("a.spec.ts:3")).toBeLessThan(150);
    expect(text.length).toBeLessThanOrEqual(500);
  });
});

describe("regressionCommand", () => {
  const o = { root: "/work/src", dir: "/art/d", baseUrl: "http://127.0.0.1:3333", dbUrl: DB_URL, broken: false };
  it("runs the project's playwright with the global timeout and no database URL in argv", () => {
    const c = regressionCommand(o, {});
    expect(c.bin).toMatch(/node_modules\/\.bin\/playwright$/);
    expect(c.args).toContain("--global-timeout=600000");
    expect(c.args.join(" ")).not.toContain("postgres");
    expect(c.args.join(" ")).toContain("/work/src/playwright.config.ts");
  });
  it("passes exactly the allow-listed parent variables and the gate's own, never a secret or an ambient DB setting", () => {
    const parent = { DOCKER_HOST: "x", DATABASE_URL: "y", NODE_OPTIONS: "z", SSH_AUTH_SOCK: "s", GH_TOKEN: "t", PGPORT: "1", HOURGLASS_DEPLOY_BREAK_REGRESSION: "1", PATH: "/bin", HOME: "/h" };
    const c = regressionCommand(o, parent);
    expect(Object.keys(c.env).sort()).toEqual(["E2E_APP_ENV", "E2E_BASE_URL", "E2E_DATABASE_URL", "E2E_TARGET", "HOME", "PATH", "PLAYWRIGHT_JSON_OUTPUT_FILE", "pnpm_config_verify_deps_before_run"]);
    expect(c.env).toMatchObject({ pnpm_config_verify_deps_before_run: "false", E2E_TARGET: "release", E2E_APP_ENV: "e2e", E2E_BASE_URL: o.baseUrl, E2E_DATABASE_URL: DB_URL });
  });
  it("the allow-list and the forbidden list are disjoint", () => {
    expect(forbiddenEnvNames(Object.fromEntries(REGRESSION_ENV_ALLOW.map((n) => [n, "1"])))).toEqual([]);
  });
  it("broken runs health.spec.ts against an app env it cannot match; only runs that spec alone", () => {
    expect(regressionCommand({ ...o, broken: true }, {}).args.at(-1)).toBe("tests/e2e/health.spec.ts");
    expect(regressionCommand({ ...o, broken: true }, {}).env.E2E_APP_ENV).toBe("0-broken-on-purpose");
    expect(regressionCommand({ ...o, only: "tests/e2e/auth.spec.ts" }, {}).args.at(-1)).toBe("tests/e2e/auth.spec.ts");
  });
});

describe("regressionLine", () => {
  const r = (seconds: number, only?: string) => ({ summary: { ...summarizeReport(green) }, seconds, db: CI, only });
  it("reports passed, skipped, seconds, image and database, and flags a run over the target", () => {
    expect(regressionLine(r(100), "hourglass:0123456789ab")).toBe(`2 passed, 1 skipped in 100s on hourglass:0123456789ab + ${CI}`);
    expect(regressionLine(r(200), "hourglass:0123456789ab")).toContain("(over the 180s target)");
  });
  it("says so when only one spec ran", () => {
    expect(regressionLine(r(9, "tests/e2e/health.spec.ts"), "hourglass:0123456789ab")).toMatch(/ \(only tests\/e2e\/health\.spec\.ts\)$/);
  });
});

describe("regressionTest", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  type Opts = {
    testingUrl?: string;
    dbUrl?: string;
    user?: { uid: number; username: string };
    playwright?: "green" | "red" | "none";
    startApp?: () => Promise<never>;
    waitHealthy?: () => Promise<never>;
    createDb?: () => Promise<never>;
    migrate?: () => Promise<never>;
    createRole?: () => Promise<never>;
    roleProblem?: string;
    run?: (cmd: string, args: string[]) => RunResult | Error;
    only?: string;
    broken?: boolean;
    signal?: AbortSignal;
    stop?: Error;
  };

  function setup(f: Opts = {}) {
    const root = mkdtempSync(join(tmpdir(), "reg-test-"));
    dirs.push(root);
    const artifactsRoot = join(root, "artifacts");
    const calls: string[] = [];
    const runCalls: { cmd: string; args: string[]; depth: number; inheritEnv?: boolean; signal?: AbortSignal | null }[] = [];
    let depth = 0;
    const deps = {
      user: () => f.user ?? { uid: 501, username: "builder" },
      testingUrl: () => f.testingUrl ?? TESTING_URL,
      env: { PATH: "/bin", HOME: "/h" },
      sleep: async () => void calls.push("sleep"),
      inRecovery: (async (fn: () => Promise<unknown>) => {
        depth++;
        try {
          return await fn();
        } finally {
          depth--;
        }
      }) as never,
      createDb: (f.createDb ??
        (async () => {
          calls.push("createDb");
          return { name: CI, url: f.dbUrl ?? DB_URL, drop: async () => void calls.push(`drop@${depth}`) };
        })) as never,
      createRole: (f.createRole ??
        (async (url: string, name: string) => {
          calls.push(`createRole ${url} ${name}`);
          return { role: ROLE, url: url.replace("u:p@", `${ROLE}:${PASSWORD}@`) };
        })) as never,
      roleProblem: async (...a: unknown[]) => (calls.push(`roleProblem ${a.join(" ")}`), f.roleProblem ?? null),
      migrate: (f.migrate ?? (async () => (calls.push("migrate"), { applied: 1, migrations: [] }))) as never,
      startApp: (f.startApp ??
        (async (...a: unknown[]) => {
          calls.push(`startApp ${JSON.stringify(a)}`);
          return { url: "http://127.0.0.1:3333", name: "hourglass-regression-x", stop: async () => void calls.push(`stop@${depth}`) };
        })) as never,
      waitHealthy: (f.waitHealthy ?? (async () => void calls.push("waitHealthy"))) as never,
      run: (async (cmd: string, args: readonly string[], opts: { env?: Record<string, string>; inheritEnv?: boolean; signal?: AbortSignal | null } = {}) => {
        if (f.stop && depth === 0) throw f.stop; // after a stop exec.ts refuses every command outside inRecovery
        runCalls.push({ cmd, args: [...args], depth, inheritEnv: opts.inheritEnv, signal: opts.signal });
        if (cmd === "docker") {
          const custom = f.run?.(cmd, [...args]);
          if (custom instanceof Error) throw custom;
          if (custom) return custom;
          return { code: 0, out: args[0] === "ps" ? "cid1\n" : "", err: "" };
        }
        calls.push("playwright");
        const file = opts.env?.PLAYWRIGHT_JSON_OUTPUT_FILE;
        const kind = f.playwright ?? "green";
        if (file && kind !== "none") {
          mkdirSync(dirname(file), { recursive: true });
          writeFileSync(file, JSON.stringify(kind === "green" ? green : report([spec("tests/e2e/health.spec.ts", 5, "health", "unexpected", "Expected env e2e")])));
        }
        return { code: kind === "green" ? 0 : 1, out: "", err: "last stderr line" };
      }) as never,
    };
    const ctl = new AbortController();
    const o = { migrations: "/work/src/drizzle", echo: "  ", signal: f.signal ?? ctl.signal, artifactsRoot, only: f.only, broken: f.broken };
    return { deps, o, calls, runCalls, artifactsRoot, ctl };
  }

  it("runs user → testing guard → createDb → ci guard → migrate → createRole → startApp (release sha, regression kind) → waitHealthy → roleProblem → playwright, then cleans up", async () => {
    const { deps, o, calls, runCalls, artifactsRoot } = setup();
    const r = await regressionTest(SHA, "/work/src", o, deps);
    expect(r.summary.ok).toBe(true);
    expect(r.db).toBe(CI);
    expect(calls.map((c) => c.split(" ")[0])).toEqual(["createDb", "migrate", "createRole", "startApp", "waitHealthy", "roleProblem", "playwright", "stop@1", "drop@1"]);
    const start = JSON.parse(calls.find((c) => c.startsWith("startApp"))!.slice("startApp ".length)) as unknown[];
    expect(start[0]).toBe(SHA);
    expect(start[1]).toBe(CI);
    expect(start[2], "the app gets the run's own login, never the owner's").toBe(`postgres://${ROLE}:${PASSWORD}@db-test:5432/${CI}`);
    expect(calls).toContain(`createRole ${DB_URL} ${CI}`);
    expect(calls).toContain(`roleProblem ${DB_URL} http://127.0.0.1:3333 ${ROLE}`);
    expect(start[3]).toBe("regression");
    const pw = runCalls.find((c) => c.cmd !== "docker")!;
    expect(pw.inheritEnv).toBe(false);
    expect(runCalls.filter((c) => c.cmd === "docker").every((c) => c.depth === 1)).toBe(true);
    expect(existsSync(artifactsRoot) ? readdirSync(artifactsRoot) : []).toEqual([]);
  });

  it("the signal given to the suite aborts when the deploy's signal does, with its reason", async () => {
    const { deps, o, runCalls, ctl } = setup({ playwright: "none" });
    const failed = regressionTest(SHA, "/work/src", o, deps).catch((e: unknown) => e);
    await failed;
    const sig = runCalls.find((c) => c.cmd !== "docker")?.signal;
    expect(sig).toBeDefined();
    expect(sig?.aborted).toBe(false);
    ctl.abort(new Error("deploy lock lost"));
    expect(sig?.aborted).toBe(true);
    expect((sig?.reason as Error).message).toBe("deploy lock lost");
  });

  it("a red run throws RegressionFailedError leading with the failing file:line, keeps the artifacts, and still cleans up", async () => {
    const { deps, o, calls, artifactsRoot } = setup({ playwright: "red" });
    const err = await regressionTest(SHA, "/work/src", o, deps).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RegressionFailedError);
    expect((err as Error).message.startsWith("tests/e2e/health.spec.ts:5")).toBe(true);
    expect(readdirSync(artifactsRoot)).toHaveLength(1);
    expect(calls.at(-1)).toBe("drop@1");
  });

  it("no report: names the exit code and the last stderr line", async () => {
    const { deps, o } = setup({ playwright: "none" });
    await expect(regressionTest(SHA, "/work/src", o, deps)).rejects.toThrow(/exited 1 with no report: last stderr line/);
  });

  it("an app connected as anyone but the run's login stops the gate before the suite, and cleans up", async () => {
    const { deps, o, calls } = setup({ roleProblem: `an app server is connected as u, not as ${ROLE}` });
    const err = await regressionTest(SHA, "/work/src", o, deps).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RegressionFailedError);
    expect((err as Error).message).toBe(`an app server is connected as u, not as ${ROLE}`);
    expect(calls).not.toContain("playwright");
    expect(calls.slice(-2)).toEqual(["stop@1", "drop@1"]);
  });

  it.each(["green", "red", "none"] as const)("the login's password is in no argument, output, file or error of a %s run", async (playwright) => {
    const { deps, o, runCalls, artifactsRoot } = setup({ playwright, run: (_c, a) => (a[0] === "rm" ? new Error(`planted: postgres://${ROLE}:${PASSWORD}@db-test:5432/${CI} ${PASSWORD}`) : { code: 0, out: "cid1\n", err: "" }) });
    registerSecret(PASSWORD); // as createRunRole does
    const printed = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    let text: string;
    try {
      const end = await regressionTest(SHA, "/work/src", o, deps).catch((e: unknown) => e);
      text = inspect([end, printed.mock.calls, runCalls.map((c) => [c.cmd, c.args])], { depth: null, maxStringLength: null });
    } finally {
      printed.mockRestore();
    }
    const files = existsSync(artifactsRoot) ? readdirSync(artifactsRoot, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()) : [];
    for (const e of files) text += readFileSync(join(e.parentPath, e.name), "utf8");
    expect(text).toContain("planted: postgres://");
    expect(text).not.toContain(PASSWORD);
  });

  it("cleans up when waitHealthy throws", async () => {
    const { deps, o, calls } = setup({ waitHealthy: async () => Promise.reject(new Error("not healthy")) as never });
    await expect(regressionTest(SHA, "/work/src", o, deps)).rejects.toThrow("not healthy");
    expect(calls).toContain("stop@1");
    expect(calls.at(-1)).toBe("drop@1");
    expect(calls).not.toContain("playwright");
  });

  describe("refusals happen before anything is created or spawned", () => {
    it.each(REFUSED_URLS.map((r) => [r.label, r] as const))("a .env.testing URL that is %s", async (_l, r) => {
      const { deps, o, calls, runCalls, artifactsRoot } = setup({ testingUrl: r.url });
      await expect(regressionTest(SHA, "/work/src", o, { ...deps, env: { ...deps.env, ...r.env } })).rejects.toBeInstanceOf(RegressionRefusedError);
      expect(calls).toEqual([]);
      expect(runCalls).toEqual([]);
      expect(existsSync(artifactsRoot)).toBe(false);
    });

    it("a .env.testing whose own database is a rehearsal copy", async () => {
      const { deps, o, calls } = setup({ testingUrl: "postgres://u:p@localhost:54322/rehearsal_0123456789ab_1733500000000_abc123" });
      await expect(regressionTest(SHA, "/work/src", o, deps)).rejects.toBeInstanceOf(RegressionRefusedError);
      expect(calls).toEqual([]);
    });

    it.each([
      ["?port=54323", `${DB_URL}?port=54323`],
      ["a %-encoded name", "postgres://u:p@localhost:54322/%63i_1733500000000_abc123"],
      ["hourglass_test itself", TESTING_URL],
    ])("a throwaway URL with %s: migrate, startApp and run are never called, and the database is dropped", async (_l, dbUrl) => {
      const { deps, o, calls, runCalls } = setup({ dbUrl });
      await expect(regressionTest(SHA, "/work/src", o, deps)).rejects.toBeInstanceOf(RegressionRefusedError);
      expect(calls.some((c) => c.startsWith("migrate") || c.startsWith("startApp"))).toBe(false);
      expect(runCalls.filter((c) => c.cmd !== "docker")).toEqual([]);
      expect(calls).toContain("drop@1");
    });

    it.each([
      ["root", { uid: 0, username: "root" }],
      ["the production runner", { uid: 501, username: PROD_RUNNER_USER }],
    ])("running as %s", async (_l, user) => {
      const { deps, o, calls, runCalls } = setup({ user });
      await expect(regressionTest(SHA, "/work/src", o, deps)).rejects.toBeInstanceOf(RegressionRefusedError);
      expect(calls).toEqual([]);
      expect(runCalls).toEqual([]);
    });

    it.each(["../x.spec.ts", "tests/e2e/a.spec.ts --grep x", "tests/e2e/../../x.spec.ts", "tests/e2e/a.ts", "/etc/passwd"])("an `only` of %s", async (only) => {
      const { deps, o, calls } = setup({ only });
      await expect(regressionTest(SHA, "/work/src", o, deps)).rejects.toBeInstanceOf(RegressionRefusedError);
      expect(calls).toEqual([]);
    });
  });

  describe("a stop during the run (rev 4 F1)", () => {
    const stopReason = new Error("deploy lock lost");

    const stopped = (startApp: () => Promise<never>, extra: Opts = {}) => setup({ startApp, stop: stopReason, ...extra });

    it("removes this pid's regression containers by label inside inRecovery, before dropping the database, even though startApp never returned", async () => {
      const { deps, o, calls, runCalls } = stopped(async () => Promise.reject(stopReason) as never);
      await expect(regressionTest(SHA, "/work/src", o, deps)).rejects.toBe(stopReason);
      const docker = runCalls.filter((c) => c.cmd === "docker").map((c) => c.args.join(" "));
      expect(docker[0]).toBe(`ps -aq --filter label=hourglass.role=regression --filter label=hourglass.owner-pid=${process.pid}`);
      expect(docker[1]).toBe("rm --force cid1");
      expect(runCalls.filter((c) => c.cmd === "docker").every((c) => c.depth === 1)).toBe(true);
      expect(docker.filter((d) => d.startsWith("ps")).length).toBe(2); // the second pass: the CLI died, the daemon may still create the container
      expect(calls.filter((c) => c === "sleep")).toHaveLength(1);
      expect(calls.at(-1)).toBe("drop@1");
    });

    it("the label-scoped rm runs even when app was never set, so removing it from finally leaves the container: the guard fails", async () => {
      const { deps, o, runCalls } = stopped(async () => Promise.reject(stopReason) as never);
      await regressionTest(SHA, "/work/src", o, deps).catch(() => {});
      expect(runCalls.some((c) => c.args[0] === "rm")).toBe(true);
    });

    it("a failed rm is logged and the database is still dropped", async () => {
      const { deps, o, calls } = stopped(async () => Promise.reject(stopReason) as never, { run: (_c, a) => (a[0] === "rm" ? new Error("daemon went away") : { code: 0, out: "cid1\n", err: "" }) });
      await expect(regressionTest(SHA, "/work/src", o, deps)).rejects.toBe(stopReason);
      expect(calls.at(-1)).toBe("drop@1");
    });
  });

  describe("db-test out of connections before the suite starts", () => {
    it.each([
      ["createDb", { createDb: async () => Promise.reject(Object.assign(new Error("remaining connection slots are reserved"), { code: "53300" })) as never }],
      ["migrate", { migrate: async () => Promise.reject(Object.assign(new Error("sorry, too many clients already"), { code: "53300" })) as never }],
      ["createRole", { createRole: async () => Promise.reject(Object.assign(new Error("sorry, too many clients already"), { code: "53300" })) as never }],
    ])("a 53300 from %s is a RegressionFailedError naming it, not a product failure", async (_l, f) => {
      const { deps, o } = setup(f);
      const err = await regressionTest(SHA, "/work/src", o, deps).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(RegressionFailedError);
      expect((err as Error).message).toMatch(/^db-test out of connections \(53300\), not a product failure: could not create or migrate the throwaway DB; re-run when CI is idle$/);
    });

    it("any other Postgres error is rethrown unchanged", async () => {
      const boom = Object.assign(new Error("relation does not exist"), { code: "42P01" });
      const { deps, o } = setup({ migrate: async () => Promise.reject(boom) as never });
      await expect(regressionTest(SHA, "/work/src", o, deps)).rejects.toBe(boom);
    });
  });
});
