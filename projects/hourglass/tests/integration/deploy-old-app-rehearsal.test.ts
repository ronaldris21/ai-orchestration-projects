// CLK-52 AC4: the deploy rehearsal starts the image production runs now against the migrated copy and runs that
// commit's smoke (writes included, on the copy only). Proven with a migration that migrates fine but breaks the old
// app's inserts: a nullable column plus a CHECK … NOT VALID requiring it, which `pnpm migrations` allows (it is
// expand-shaped) and only the old-app rehearsal can catch.
// "Production" is a throwaway stand-in: an `app-ci-*` container running this commit (it carries the write smoke) on
// a ci_* database. The deployed commit is this commit plus the planted migration, made in a detached temporary
// worktree, so this checkout and its branches never change. Never touches app-test, app-prod or their databases.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import postgres from "postgres";
import { afterAll, beforeAll, expect, it } from "vitest";
import { registerCleanup } from "../../scripts/lib/cleanup";
import { type ThrowawayDb, createMigratedThrowawayDb, runMigrations } from "../../scripts/lib/db";
import { createRehearsalDb, envUrl, testingDbUrl, testingDbUrlInNetwork } from "../../scripts/lib/deploy/database";
import { rehearsalDbName } from "../../scripts/lib/deploy/history";
import { type AppTarget, assertStandalone, buildImage, imageRef, runningImage, shaOfImage, smokeTest, startThrowawayApp, swapApp, waitHealthy } from "../../scripts/lib/deploy/docker";
import { PROJECT_ROOT } from "../../scripts/lib/env";
import { prepareSmokeTree } from "../../scripts/lib/deploy/pipeline";
import { type Lock } from "../../scripts/lib/lock";
import { type PortClaim, claimPort } from "../../scripts/lib/ports";
import { holdDeployTestsLock } from "./helpers/deploy-tests-lock";
import { JOURNAL_PATH, readJournal } from "../../scripts/lib/migrations";
import { classifySql } from "../../scripts/lib/migration-sql";

const sh = (cmd: string, args: string[], cwd = PROJECT_ROOT) => {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")}: ${r.stderr || r.stdout}`);
  return r.stdout.trim();
};
const ready = spawnSync("docker", ["info"]).status === 0;
const PLANT = `ALTER TABLE "time_entries" ADD COLUMN "rehearsal_probe" integer;--> statement-breakpoint
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_rehearsal_probe_set" CHECK ("rehearsal_probe" IS NOT NULL) NOT VALID;`;

let head = "";
let plantSha = "";
let work = "";
let tree = "";
let db: ThrowawayDb;
let app: AppTarget & { kind: "standalone" };
let unregister = () => {};
let testsLock: Lock | undefined;
let portClaim: PortClaim | undefined;
let lockName = "";

beforeAll(async () => {
  if (!ready) return;
  testsLock = await holdDeployTestsLock();
  lockName = `deploy-test-${process.pid}-${randomBytes(3).toString("hex")}`;
  head = sh("git", ["rev-parse", "HEAD"]);
  work = mkdtempSync(join(tmpdir(), "hourglass-clk52-"));
  const prefix = sh("git", ["rev-parse", "--show-prefix"]).replace(/\/$/, "");
  const top = sh("git", ["rev-parse", "--show-toplevel"]);
  sh("git", ["worktree", "add", "--quiet", "--detach", join(work, "wt"), head], top);
  tree = join(work, "wt", prefix);
  symlinkSync(join(PROJECT_ROOT, "node_modules"), join(tree, "node_modules"), "dir");
  // docker compose loads every env file the compose file names; link them rather than copy any secret.
  for (const env of [".env.development", ".env.testing", ".env.production"]) symlinkSync(join(PROJECT_ROOT, env), join(tree, env));
  const journal = readJournal(tree);
  const last = journal.entries.at(-1)!;
  const n = String(Number(last.tag.split("_")[0]) + 1).padStart(4, "0");
  journal.entries.push({ ...last, idx: journal.entries.length, when: Date.now(), tag: `${n}_rehearsal_plant` });
  writeFileSync(join(tree, JOURNAL_PATH), JSON.stringify(journal, null, 2));
  writeFileSync(join(tree, "drizzle", `${n}_rehearsal_plant.sql`), PLANT);
  copyFileSync(join(tree, "drizzle", "meta", `${last.tag.split("_")[0]}_snapshot.json`), join(tree, "drizzle", "meta", `${n}_snapshot.json`));
  sh("git", ["add", "-f", "drizzle"], tree);
  sh("git", ["-c", "user.name=clk52", "-c", "user.email=clk52@example.test", "commit", "--quiet", "-m", "test: planted migration"], tree);
  plantSha = sh("git", ["rev-parse", "HEAD"], tree);

  // "Production" runs this commit, which carries the write smoke.
  const ctx = join(work, "head-src");
  sh("mkdir", [ctx]);
  sh("sh", ["-c", `git archive --format=tar ${head}:${prefix} | tar -x -C ${ctx}`], top);
  await buildImage(head, ctx, "  head image: ");
  db = await createMigratedThrowawayDb("ci");
  portClaim = await claimPort();
  const port = portClaim.port;
  app = {
    kind: "standalone",
    name: `app-ci-${process.pid}-${randomBytes(3).toString("hex")}`,
    port,
    url: `http://127.0.0.1:${port}`,
    env: "ci-standin",
    databaseUrlInNetwork: testingDbUrlInNetwork(db.name),
    authSecret: randomBytes(32).toString("hex"),
  };
  assertStandalone(app);
  unregister = registerCleanup(() => void spawnSync("docker", ["rm", "--force", app.name]));
  await swapApp(app, head, "  stand-in: ");
  await waitHealthy(app.url, head, 60_000);
}, 2_400_000);

afterAll(async () => {
  if (!ready) return;
  await testsLock?.release();
  if (app) spawnSync("docker", ["rm", "--force", app.name]);
  unregister();
  await portClaim?.release();
  await db?.drop();
  if (plantSha) spawnSync("docker", ["rmi", "--force", imageRef(plantSha)]); // so no other test takes it for "previous"
  spawnSync("git", ["worktree", "remove", "--force", join(work, "wt")], { cwd: PROJECT_ROOT });
  rmSync(work, { recursive: true, force: true });
});

it.skipIf(!ready)("the plant is expand-shaped: pnpm migrations' classifier allows every statement", async () => {
  expect((await classifySql(PLANT)).map((s) => s.verdict)).toEqual(["expand", "expand"]);
});

it.skipIf(!ready)("control: the same image and write smoke pass on a copy migrated without the plant, and a smoke that skips a test does not count (CLK-297)", async () => {
  const copy = await createRehearsalDb(rehearsalDbName(head));
  try {
    await runMigrations(copy.url);
    const old = await startThrowawayApp(head, copy.name, testingDbUrlInNetwork(copy.name), "rehearsal");
    try {
      await waitHealthy(old.url, head, 60_000);
      await smokeTest(old.url, "rehearsal", head, "  control: ", PROJECT_ROOT, true);
      const skipping = await prepareSmokeTree(head, work, "skip-src");
      writeFileSync(join(skipping, "tests", "smoke", "planted.spec.ts"), 'import { test } from "@playwright/test";\ntest.skip("planted", () => {});\n');
      await expect(smokeTest(old.url, "rehearsal", head, "  planted skip: ", skipping, true)).rejects.toThrow(/skipped a test/);
    } finally {
      await old.stop();
    }
  } finally {
    await copy.drop();
  }
}, 300_000);

it.skipIf(!ready)("a migration the running app can't write under: the rehearsal's old-app smoke refuses it, production untouched", async () => {
  const child = spawn(
    process.execPath,
    ["--import", "tsx", join(tree, "tests/integration/fixtures/standin-deploy.ts"), db.name, join(work, "backups"), join(work, "deploys.tsv"), app.name, String(app.port), "production", lockName],
    { cwd: tree, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, HOURGLASS_CI_AUTH_SECRET: app.authSecret } },
  );
  // Who each app on this run's rehearsal copy is connected as, sampled while the deploy runs.
  const logins = new Set<string>();
  const sampler = postgres(envUrl("testing"), { max: 1, onnotice: () => {} });
  const sample = async () => {
    const rows = await sampler<{ login: string }[]>`
      select distinct usename::text as login from pg_stat_activity
      where datname like ${`rehearsal\\_${plantSha.slice(0, 12)}\\_%`} and application_name = 'hourglass-app' and usename is not null`;
    for (const r of rows) logins.add(r.login);
  };
  const [{ owner }] = (await sampler`select current_user::text as owner`) as unknown as [{ owner: string }];
  let out = "";
  child.stdout.on("data", (c: Buffer) => (out += c.toString()));
  child.stderr.on("data", (c: Buffer) => (out += c.toString()));
  const exit = new Promise<number | null>((r) => child.once("exit", (c) => r(c)));
  let running = true;
  void exit.then(() => (running = false));
  try {
    while (running) {
      await sample();
      await new Promise((r) => setTimeout(r, 100));
    }
  } finally {
    await sampler.end();
  }
  const code = await exit;
  expect(code, `private lock ${lockName} was held (a leak)\n${out}`).not.toBe(75);
  mkdirSync(join(PROJECT_ROOT, "test-results"), { recursive: true });
  writeFileSync(join(PROJECT_ROOT, "test-results", "deploy-old-app-rehearsal.log"), out); // evidence for the ticket
  expect(code).not.toBe(0);
  // The copy migrated (migrate succeeded), the new image booted on it, then the old app failed its own smoke.
  // The image "production" runs, although the planted commit's image, built by this deploy, is newer (CLK-235).
  expect(out).toContain(`old app ${imageRef(head)} up on the migrated copy`);
  expect(out).toContain("fails its smoke on the migrated schema");
  // CLK-104: the new image ran with the copy's own login. The old one has no label that says it was tested with one, so it
  // keeps the owner's, as in production.
  const login = /connected as (rehearsal_\w+_app)$/m.exec(out)?.[1];
  expect(login).toMatch(new RegExp(`^rehearsal_${plantSha.slice(0, 12)}_`));
  expect([...logins].filter((l) => l !== login)).toEqual([owner]);
  expect(out.match(/(?<!sha256:)\b[0-9a-f]{64}\b/g), "no login's password (64 hex) in the output").toBeNull();
  expect(out).toContain("the running app still signs up, tracks time");
  expect(out).not.toContain("▶ prod");
  expect(readFileSync(join(work, "deploys.tsv"), "utf8").trim().split("\n").at(-1)).toMatch(/\tfailed\t.*rehearsal/);
  // Production (the stand-in) is untouched: same image, no planted column.
  expect(shaOfImage(await runningImage(app))).toBe(head.slice(0, 12));
  const sql = postgres(testingDbUrl(db.name), { max: 1, onnotice: () => {} });
  try {
    const cols = await sql`select 1 from information_schema.columns where table_name = 'time_entries' and column_name = 'rehearsal_probe'`;
    expect(cols).toHaveLength(0);
  } finally {
    await sql.end();
  }
}, 1_200_000);
