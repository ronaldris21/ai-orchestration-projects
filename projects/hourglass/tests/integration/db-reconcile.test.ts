// The deploy's `db` step (CLK-68) on a stand-in: a throwaway compose project `hgci-<pid>-<hex>` with its own `db-prod`
// service, own volume and own 127.0.0.1 port, started with no memory settings, then reconciled to the real db-prod
// settings read from infra/docker-compose.yml. It never touches clockify-db-prod-1 or any clockify container.
// Teardown: `down -v` of the stand-in project only, also on SIGINT/SIGTERM.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { registerCleanup } from "../../scripts/lib/cleanup";
import { withSql } from "../../scripts/lib/deploy/database";
import {
  type DbReconcile,
  type DbStepState,
  composeContainer,
  composeSettings,
  type MemSettings,
  reconcileProdDb,
  recoverProdDb,
  runningSettings,
} from "../../scripts/lib/deploy/db-container";
import { COMPOSE_FILE } from "../../scripts/lib/deploy/docker";
import { type Lock, acquireLock } from "../../scripts/lib/lock";

const runId = `${process.pid}-${randomBytes(3).toString("hex")}`;
const dir = mkdtempSync(join(tmpdir(), `hgci-reconcile-${runId}-`));
const docker = (...args: string[]) => spawnSync("docker", args, { encoding: "utf8" });
const projects: string[] = [];
const images: string[] = [];

function teardown() {
  for (const p of projects) docker("compose", "-p", p, "-f", join(dir, `${p}.yml`), "down", "-v", "--timeout", "5");
  for (const i of images) docker("image", "rm", "-f", i);
  rmSync(dir, { recursive: true, force: true });
}
const unregister = registerCleanup(teardown);

/** A stand-in base file: service db-prod, trust auth on 127.0.0.1 only, the real healthcheck, no memory settings. */
function baseFile(project: string, image: string, port: number): string {
  const file = join(dir, `${project}.yml`);
  writeFileSync(
    file,
    [
      "services:",
      "  db-prod:",
      `    image: ${image}`,
      "    environment: { POSTGRES_USER: ci, POSTGRES_DB: ci, POSTGRES_HOST_AUTH_METHOD: trust }",
      `    ports: ["127.0.0.1:${port}:5432"]`,
      "    volumes: [db-prod:/var/lib/postgresql]",
      `    labels: { hourglass.role: db-reconcile-test, hourglass.owner-pid: "${process.pid}" }`,
      "    healthcheck:",
      '      test: ["CMD-SHELL", "pg_isready -U ci -d ci"]',
      "      interval: 1s",
      "      timeout: 3s",
      "      retries: 60",
      "volumes:",
      "  db-prod:",
      "",
    ].join("\n"),
  );
  return file;
}

/** The real db-prod's memory settings, written as a compose overlay for the stand-in (image optional). */
function overlayFile(project: string, s: MemSettings, image?: string): string {
  const file = join(dir, `${project}.overlay.yml`);
  const lines = ["services:", "  db-prod:", `    oom_score_adj: ${s.oomScoreAdj}`, `    mem_reservation: ${s.memoryReservation}`];
  if (s.memory) lines.push(`    mem_limit: ${s.memory}`, `    memswap_limit: ${s.memorySwap}`);
  if (s.stopTimeoutS !== null) lines.push(`    stop_grace_period: ${s.stopTimeoutS}s`);
  if (image) lines.push(`    image: ${image}`);
  writeFileSync(file, `${lines.join("\n")}\n`);
  return file;
}

/** Starts a stand-in project on a random 55xxx port; docker's bind decides, a clash retries with another port. */
function startStandIn(image: string): { project: string; base: string; url: string } {
  const project = `hgci-${runId}-${projects.length}`;
  projects.push(project);
  let last = "";
  for (let attempt = 0; attempt < 10; attempt++) {
    const port = 55000 + Math.floor(Math.random() * 1000);
    const base = baseFile(project, image, port);
    const r = docker("compose", "-p", project, "-f", base, "up", "--detach", "--wait", "--wait-timeout", "90");
    if (r.status === 0) return { project, base, url: `postgres://ci@127.0.0.1:${port}/ci` };
    last = r.stderr;
    docker("compose", "-p", project, "-f", base, "down", "-v", "--timeout", "5");
    if (!/port is already allocated|address already in use/i.test(last)) break;
  }
  throw new Error(`stand-in did not start: ${last}`);
}

let real: MemSettings;
let lock: Lock;
const logs: string[] = [];
const log = (m: string) => void logs.push(m);
const ctx = (state: DbStepState = { recreateStarted: false }) => ({ lock, app: null, appSha: "", log, state });

beforeAll(async () => {
  real = await composeSettings(["-f", COMPOSE_FILE], "db-prod");
  lock = await acquireLock(`db-reconcile-test-${runId}`);
});

afterAll(async () => {
  await lock?.release();
  teardown();
  unregister();
});

describe("reconcileProdDb on a stand-in db-prod", () => {
  it("compose gives db-prod an OOM guard to reconcile to", () => {
    expect(real.oomScoreAdj).toBeLessThan(0);
    expect(real.memory).toBe(0);
  });

  it("recreates once with the real settings, keeps the volume and every row, then is a no-op", { timeout: 240_000 }, async () => {
    const s = startStandIn("postgres:18-alpine");
    await withSql(s.url, async (sql) => {
      await sql`create table entries (id serial primary key, note text)`;
      await sql`insert into entries (note) select 'row ' || g from generate_series(1, 500) g`;
    });
    const r: DbReconcile = {
      composeArgs: ["-p", s.project, "-f", s.base, "-f", overlayFile(s.project, real)],
      service: "db-prod",
      dbUrl: s.url,
      expect: { project: s.project, volume: `${s.project}_db-prod` },
    };
    const before = await runningSettings(await composeContainer(r.composeArgs, "db-prod"));
    expect(before.oomScoreAdj).toBe(0);

    const first = await reconcileProdDb(r, ctx());
    expect(first).toMatch(/recreated/);
    const after = await runningSettings(await composeContainer(r.composeArgs, "db-prod"));
    expect(after.id).not.toBe(before.id);
    expect(after).toMatchObject({ oomScoreAdj: real.oomScoreAdj, memoryReservation: real.memoryReservation, memory: 0, stopTimeoutS: real.stopTimeoutS, volume: before.volume });
    expect(await withSql(s.url, (sql) => sql<{ n: number }[]>`select count(*)::int as n from entries`)).toEqual([{ n: 500 }]);
    expect(logs.join("\n")).toMatch(/identical before and after/);
    const adj = docker("exec", after.id, "sh", "-c", "cat /proc/1/oom_score_adj").stdout.trim();
    expect(Number(adj)).toBe(real.oomScoreAdj);

    const second = await reconcileProdDb(r, ctx());
    expect(second).toMatch(/matches compose \(no restart\)/);
    expect((await runningSettings(await composeContainer(r.composeArgs, "db-prod"))).id).toBe(after.id);
  });

  it("refuses before stopping anything when the running image differs from compose's", { timeout: 180_000 }, async () => {
    const other = `hgci-pg-${runId}`;
    images.push(other);
    const built = spawnSync("docker", ["build", "--quiet", "--tag", other, "-"], { input: "FROM postgres:18-alpine\nLABEL hourglass.role=db-reconcile-test\n", encoding: "utf8" });
    expect(built.status, built.stderr).toBe(0);
    const s = startStandIn(other);
    const r: DbReconcile = {
      composeArgs: ["-p", s.project, "-f", s.base, "-f", overlayFile(s.project, real, "postgres:18-alpine")],
      service: "db-prod",
      dbUrl: s.url,
      expect: { project: s.project, volume: `${s.project}_db-prod` },
    };
    const before = await runningSettings(await composeContainer(r.composeArgs, "db-prod"));
    const state: DbStepState = { recreateStarted: false };
    await expect(reconcileProdDb(r, ctx(state))).rejects.toThrow(/refusing to recreate db-prod: image/);
    expect(state.recreateStarted).toBe(false);
    // The deploy's catch for the refused step (runDeploy → recoverProdDb) must leave the container alone.
    expect(await recoverProdDb(r, state, lock, log)).toBe("untouched");
    // Even told the restart had started, recovery re-checks the image before any `up`.
    expect(await recoverProdDb(r, { recreateStarted: true }, lock, log)).toBe("refused");
    const now = await runningSettings(await composeContainer(r.composeArgs, "db-prod"));
    expect(now.id).toBe(before.id);
    expect(now.image).toBe(before.image);
    expect(now.oomScoreAdj).toBe(0);
  });

  it("refuses when the data volume is not the expected one", { timeout: 120_000 }, async () => {
    const s = startStandIn("postgres:18-alpine");
    const r: DbReconcile = {
      composeArgs: ["-p", s.project, "-f", s.base, "-f", overlayFile(s.project, real)],
      service: "db-prod",
      dbUrl: s.url,
      expect: { project: s.project, volume: "clockify_db-prod" },
    };
    const before = await runningSettings(await composeContainer(r.composeArgs, "db-prod"));
    await expect(reconcileProdDb(r, ctx())).rejects.toThrow(/refusing to recreate db-prod: data volume/);
    const lost = { assertHeld: () => Promise.reject(new Error("deploy lock lost")) };
    expect(await recoverProdDb(r, { recreateStarted: true }, lost, log)).toBe("skipped");
    expect((await runningSettings(await composeContainer(r.composeArgs, "db-prod"))).id).toBe(before.id);
  });
});
