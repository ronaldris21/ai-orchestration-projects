// The deploy's regression gate: the full e2e suite against the release image in a throwaway container on a throwaway
// `ci_*` database, before anything shared is touched. The app logs in as the run's restricted role. A red, refused or
// stopped run throws before the `test` step.
import { mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { assertDbTarget } from "../../../src/db/target-guard";
import { CI_DB, TESTING_SERVER_DB } from "../db-targets";
import { createRunRole, serverRoleProblem } from "../app-role";
import { createThrowawayDb, runMigrations } from "../db";
import { PROJECT_ROOT, maskSecrets } from "../env";
import { envUrl, inNetworkUrl } from "./database";
import { startThrowawayApp, removeRegressionContainers, waitHealthy } from "./docker";
import { inRecovery, run } from "./exec";

export const REGRESSION_TARGET_S = 180;
export const REGRESSION_BUDGET_MS = 600_000;
export const REGRESSION_WATCHDOG_MS = 720_000;
export const PROD_RUNNER_USER = "hourglass-prod";
const KEEP_RED_RUNS = 10;
const ONLY_SPEC = /^tests\/e2e\/[\w/-]+\.spec\.ts$/;

export const REGRESSION_ENV_ALLOW: readonly string[] = ["PATH", "HOME", "TMPDIR", "USER", "LANG", "LC_ALL", "TZ", "PW_EXECUTABLE_PATH", "PLAYWRIGHT_BROWSERS_PATH", "CI", "NO_COLOR", "FORCE_COLOR"];

export type RegressionSummary = { ok: boolean; passed: number; failed: number; skipped: number; failing: string[]; outOfConnections: number; cut: boolean };

export class RegressionError extends Error {}
export class RegressionFailedError extends RegressionError {}
export class RegressionRefusedError extends RegressionError {}

const EXHAUSTED = /\b53300\b|too many clients already|remaining connection slots are reserved/i;
export const connectionExhausted = (text: string): boolean => EXHAUSTED.test(text);

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (typeof v === "object" && v !== null ? (v as Json) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const ANSI = /\u001b\[[0-9;]*m/g;

function* specsOf(suite: Json): Generator<Json> {
  for (const s of list(suite.specs)) yield obj(s);
  for (const child of list(suite.suites)) yield* specsOf(obj(child));
}

const specFile = (file: unknown): string => {
  const f = String(file);
  const i = f.indexOf("tests/e2e/");
  return i >= 0 ? f.slice(i) : f;
};

const errorText = (result: Json): string => [obj(result.error).message, ...list(result.errors).map((e) => obj(e).message)].filter((m): m is string => typeof m === "string").join("\n");

export function summarizeReport(report: unknown): RegressionSummary {
  const root = obj(report);
  const s: RegressionSummary = { ok: false, passed: 0, failed: 0, skipped: 0, failing: [], outOfConnections: 0, cut: false };
  let cut = list(root.errors).length > 0;
  for (const suite of list(root.suites)) {
    for (const spec of specsOf(obj(suite))) {
      for (const t of list(spec.tests).map(obj)) {
        const results = list(t.results).map(obj);
        const last = results.at(-1) ?? {};
        if (results.some((r) => r.status === "interrupted" || r.status === "timedOut")) cut = true;
        if (t.status === "skipped") s.skipped++;
        else if (t.status === "expected") s.passed++;
        else {
          s.failed++;
          if (s.failing.length < 5) s.failing.push(`${specFile(spec.file)}:${String(spec.line)} › ${String(spec.title)} [${String(t.projectName)}]`);
          if (connectionExhausted(maskSecrets(errorText(last)).replace(ANSI, ""))) s.outOfConnections++;
        }
      }
    }
  }
  s.cut = cut;
  s.ok = s.passed >= 1 && s.failed === 0 && !cut;
  return s;
}

export function failureText(s: RegressionSummary, seconds: number, dir: string): string {
  if (s.failed === 0) {
    const why = s.cut ? "the run was cut short (global timeout or an interrupted test)" : "no test ran";
    return `regression ended early: ${why} (${s.passed} passed, ${s.skipped} skipped, ${seconds}s); artifacts ${dir}`.slice(0, 500);
  }
  const first = s.failing[0] ?? "a test";
  const counts = `(+${Math.max(s.failed - 1, 0)} more; ${s.failed} failed, ${s.passed} passed, ${seconds}s); artifacts ${dir}`;
  const lead = s.outOfConnections > 0 ? `db-test out of connections (53300), not a product failure (${s.outOfConnections} of ${s.failed} failing tests): ` : "";
  const other = s.outOfConnections > 0 && s.outOfConnections < s.failed ? `; ${s.failed - s.outOfConnections} other failures are separate` : "";
  return `${lead}${first} failed ${counts}${other}`.slice(0, 500);
}

const EXHAUSTED_TEXT = "db-test out of connections (53300), not a product failure: could not create or migrate the throwaway DB; re-run when CI is idle";

type CommandInput = { root: string; dir: string; baseUrl: string; dbUrl: string; broken: boolean; only?: string };

export function regressionCommand(o: CommandInput, parentEnv: Readonly<Record<string, string | undefined>> = process.env): { bin: string; args: string[]; env: Record<string, string> } {
  const env: Record<string, string> = {};
  for (const k of REGRESSION_ENV_ALLOW) if (parentEnv[k] !== undefined) env[k] = parentEnv[k];
  Object.assign(env, {
    E2E_BASE_URL: o.baseUrl,
    E2E_DATABASE_URL: o.dbUrl,
    E2E_APP_ENV: o.broken ? "0-broken-on-purpose" : "e2e",
    E2E_TARGET: "release",
    pnpm_config_verify_deps_before_run: "false",
    PLAYWRIGHT_JSON_OUTPUT_FILE: join(o.dir, "report.json"),
  });
  const spec = o.only ? [o.only] : o.broken ? ["tests/e2e/health.spec.ts"] : [];
  return {
    bin: join(PROJECT_ROOT, "node_modules", ".bin", "playwright"),
    args: ["test", "--config", join(o.root, "playwright.config.ts"), "--reporter=list,json", "--output", join(o.dir, "test-results"), `--global-timeout=${REGRESSION_BUDGET_MS}`, ...spec],
    env,
  };
}

export type RegressionResult = { summary: RegressionSummary; seconds: number; db: string; only?: string };

export const regressionLine = (r: RegressionResult, image: string): string =>
  `${r.summary.passed} passed, ${r.summary.skipped} skipped in ${r.seconds}s on ${image} + ${r.db}${r.seconds > REGRESSION_TARGET_S ? ` (over the ${REGRESSION_TARGET_S}s target)` : ""}${r.only ? ` (only ${r.only})` : ""}`;

type Env = Readonly<Record<string, string | undefined>>;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const refused = (e: unknown) => new RegressionRefusedError(message(e));
const exhaustedBy = (e: unknown) => (e as { code?: string } | null)?.code === "53300" || connectionExhausted(message(e));
const stamp = (sha: string) => `${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}-${sha.slice(0, 12)}`;

const DEFAULT_DEPS = {
  run, inRecovery, createDb: createThrowawayDb, migrate: runMigrations, startApp: startThrowawayApp, waitHealthy,
  createRole: createRunRole, roleProblem: serverRoleProblem,
  testingUrl: () => envUrl("testing"), user: (): { uid: number; username: string } => userInfo(), env: process.env as Env,
  sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
};

export async function regressionTest(
  sha: string,
  root: string,
  o: { migrations: string; echo: string; signal: AbortSignal; artifactsRoot: string; broken?: boolean; only?: string },
  deps: Partial<typeof DEFAULT_DEPS> = {},
): Promise<RegressionResult> {
  const d = { ...DEFAULT_DEPS, ...deps };
  const user = d.user();
  if (user.uid === 0 || user.username === PROD_RUNNER_USER) throw new RegressionRefusedError(`refusing to run the regression as ${user.username}: it runs as the unprivileged deploying user`);
  if (o.only !== undefined && !ONLY_SPEC.test(o.only)) throw new RegressionRefusedError(`refusing HOURGLASS_DEPLOY_REGRESSION_SPEC "${o.only}": it must match ${ONLY_SPEC.source}`);
  try {
    assertDbTarget(d.testingUrl(), TESTING_SERVER_DB, d.env);
  } catch (err) {
    throw refused(err);
  }
  const t0 = Date.now();
  const warn = (what: string) => (e: unknown) => void process.stdout.write(maskSecrets(`${o.echo}warning: could not ${what}: ${message(e)}\n`));
  const sweep = () => removeRegressionContainers(process.pid, { run: d.run }).catch(warn("remove regression containers (the next deploy's sweep will)"));
  let db: Awaited<ReturnType<typeof createThrowawayDb>> | undefined;
  let app: Awaited<ReturnType<typeof startThrowawayApp>> | undefined;
  let login: Awaited<ReturnType<typeof createRunRole>>;
  let starting = false;
  try {
    try {
      db = await d.createDb("ci");
      assertDbTarget(db.url, CI_DB, d.env);
      await d.migrate(db.url, { migrationsFolder: o.migrations });
      login = await d.createRole(db.url, db.name);
    } catch (err) {
      if (message(err).startsWith("refusing:")) throw refused(err);
      throw exhaustedBy(err) ? new RegressionFailedError(EXHAUSTED_TEXT) : err;
    }
    starting = true;
    app = await d.startApp(sha, db.name, inNetworkUrl(login.url), "regression");
    starting = false;
    await d.waitHealthy(app.url, sha);
    const wrongLogin = await d.roleProblem(db.url, app.url, login.role);
    if (wrongLogin) throw new RegressionFailedError(wrongLogin);
    const dir = join(o.artifactsRoot, stamp(sha));
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (const old of readdirSync(o.artifactsRoot).sort().slice(0, -KEEP_RED_RUNS)) rmSync(join(o.artifactsRoot, old), { recursive: true, force: true });
    const cmd = regressionCommand({ root, dir, baseUrl: app.url, dbUrl: db.url, broken: o.broken === true, only: o.only }, d.env);
    const signal = AbortSignal.any([o.signal, AbortSignal.timeout(REGRESSION_WATCHDOG_MS)]);
    const result = await d.run(cmd.bin, cmd.args, { cwd: root, env: cmd.env, inheritEnv: false, echo: o.echo, signal }).catch((err: unknown) => {
      if (o.signal.aborted) throw o.signal.reason;
      throw signal.aborted ? new RegressionFailedError(`regression hung past ${REGRESSION_WATCHDOG_MS / 1000}s; killed`) : err;
    });
    const seconds = Math.round((Date.now() - t0) / 1000);
    let summary: RegressionSummary;
    try {
      summary = summarizeReport(JSON.parse(readFileSync(join(dir, "report.json"), "utf8")));
    } catch {
      throw new RegressionFailedError(maskSecrets(`regression exited ${result.code} with no report: ${result.err.trim().split("\n").at(-1) ?? ""}`).slice(0, 500));
    }
    if (!summary.ok) {
      throw new RegressionFailedError(failureText(summary, seconds, dir));
    }
    rmSync(dir, { recursive: true, force: true });
    return { summary, seconds, db: db.name, only: o.only };
  } finally {
    await d.inRecovery(async () => {
      await sweep();
      if (starting) {
        await d.sleep(2_000);
        await sweep();
      }
      await app?.stop().catch(warn("release the regression port claim"));
      await db?.drop().catch(warn(`drop ${db.name}`));
    });
  }
}
