// The deploy's `db` step (CLK-68) on stand-ins (helpers/db-standin.ts): throwaway compose projects with their own
// `db-prod` service, volume and 127.0.0.1 port, started with no memory settings, then reconciled to the real db-prod
// settings read from infra/docker-compose.yml. It never touches clockify-db-prod-1 or any clockify container.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withSql } from "../../scripts/lib/deploy/database";
import {
  type DbStepState,
  composeContainer,
  composeSettings,
  type MemSettings,
  reconcileProdDb,
  recoverProdDb,
  runningSettings,
} from "../../scripts/lib/deploy/db-container";
import { COMPOSE_FILE } from "../../scripts/lib/deploy/docker";
import { bindStopSignal } from "../../scripts/lib/deploy/exec";
import { type Lock, acquireLock } from "../../scripts/lib/lock";
import { dbStandIns, docker } from "./helpers/db-standin";

const standIns = dbStandIns();
let real: MemSettings;
let lock: Lock;
const logs: string[] = [];
const log = (m: string) => void logs.push(m);
const ctx = (state: DbStepState = { recreateStarted: false }) => ({ lock, app: null, appSha: "", log, state });
const inspect = (id: string) => JSON.parse(docker("inspect", id).stdout)[0] as { Id: string; Image: string; State: { Status: string }; HostConfig: { OomScoreAdj: number } };

beforeAll(async () => {
  real = await composeSettings(["-f", COMPOSE_FILE], "db-prod");
  lock = await acquireLock(`db-reconcile-test-${standIns.runId}`);
});

afterAll(async () => {
  await lock?.release();
  standIns.teardown();
});

describe("reconcileProdDb on a stand-in db-prod", () => {
  it("compose gives db-prod an OOM guard to reconcile to", () => {
    expect(real.oomScoreAdj).toBeLessThan(0);
    expect(real.memory).toBe(0);
  });

  it("recreates once with the real settings, keeps the volume and every row, then is a no-op", { timeout: 240_000 }, async () => {
    const s = standIns.start();
    await withSql(s.url, async (sql) => {
      await sql`create table entries (id serial primary key, note text)`;
      await sql`insert into entries (note) select 'row ' || g from generate_series(1, 500) g`;
    });
    const r = standIns.reconcileFor(s, real);
    const before = await runningSettings(await composeContainer(r.composeArgs, "db-prod"));
    expect(before.oomScoreAdj).toBe(0);

    const state: DbStepState = { recreateStarted: false };
    expect(await reconcileProdDb(r, ctx(state))).toMatch(/recreated/);
    expect(state.recreateStarted).toBe(true);
    const after = await runningSettings(await composeContainer(r.composeArgs, "db-prod"));
    expect(after.id).not.toBe(before.id);
    expect(after).toMatchObject({ oomScoreAdj: real.oomScoreAdj, memoryReservation: real.memoryReservation, memory: 0, stopTimeoutS: real.stopTimeoutS, volume: before.volume });
    expect(await withSql(s.url, (sql) => sql<{ n: number }[]>`select count(*)::int as n from entries`)).toEqual([{ n: 500 }]);
    expect(logs.join("\n")).toMatch(/identical before and after/);
    expect(Number(docker("exec", after.id, "sh", "-c", "cat /proc/1/oom_score_adj").stdout.trim())).toBe(real.oomScoreAdj);

    expect(await reconcileProdDb(r, ctx())).toMatch(/matches compose \(no restart\)/);
    expect((await runningSettings(await composeContainer(r.composeArgs, "db-prod"))).id).toBe(after.id);
  });

  it("refuses before stopping anything when the running image differs from compose's", { timeout: 180_000 }, async () => {
    const s = standIns.start(standIns.otherImage());
    const r = standIns.reconcileFor(s, real, { image: "postgres:18-alpine" });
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
    const s = standIns.start();
    const r = standIns.reconcileFor(s, real, { volume: "clockify_db-prod" });
    const before = await runningSettings(await composeContainer(r.composeArgs, "db-prod"));
    await expect(reconcileProdDb(r, ctx())).rejects.toThrow(/refusing to recreate db-prod: data volume/);
    const lost = { assertHeld: () => Promise.reject(new Error("deploy lock lost")) };
    expect(await recoverProdDb(r, { recreateStarted: true }, lost, log)).toBe("skipped");
    expect((await runningSettings(await composeContainer(r.composeArgs, "db-prod"))).id).toBe(before.id);
  });

  it("refuses, touching nothing, when the service has a stray second container", { timeout: 120_000 }, async () => {
    const s = standIns.start();
    const r = standIns.reconcileFor(s, real);
    const [id] = standIns.containersOf(s);
    const labels = inspectLabels(id!);
    const keep = ["com.docker.compose.project", "com.docker.compose.service", "com.docker.compose.oneoff", "com.docker.compose.project.config_files", "com.docker.compose.project.working_dir", "com.docker.compose.version", "com.docker.compose.config-hash", "com.docker.compose.image"];
    const args = keep.filter((k) => labels[k] !== undefined).flatMap((k) => ["--label", `${k}=${labels[k]}`]);
    const stray = docker("create", ...args, "--label", "com.docker.compose.container-number=2", "--name", `${s.project}-db-prod-stray`, "postgres:18-alpine");
    expect(stray.status, stray.stderr).toBe(0);
    await expect(composeContainer(r.composeArgs, "db-prod")).rejects.toThrow(/db-prod has 2 containers/);
    await expect(reconcileProdDb(r, ctx())).rejects.toThrow(/2 containers/);
    expect(await recoverProdDb(r, { recreateStarted: true }, lock, log)).toBe("refused");
    expect(inspect(id!)).toMatchObject({ Id: id, State: { Status: "running" }, HostConfig: { OomScoreAdj: 0 } });
  });

  // Last in the file: a fired stop signal stays bound for this test process, so nothing after it may use exec's run().
  it("a stop (lost lock, signal) during db-prod's `up` can't cut it short: one running db-prod with the new settings", { timeout: 240_000 }, async () => {
    const s = standIns.start();
    const r = standIns.reconcileFor(s, real);
    const [oldId] = standIns.containersOf(s);
    const stop = new AbortController();
    bindStopSignal(stop.signal);
    const state: DbStepState = { recreateStarted: false };
    const fire = setInterval(() => {
      if (state.recreateStarted) setTimeout(() => stop.abort(new Error("deploy lock lost (test)")), 500);
      if (state.recreateStarted) clearInterval(fire);
    }, 50);
    await expect(reconcileProdDb(r, ctx(state))).rejects.toThrow(/deploy lock lost \(test\)/);
    clearInterval(fire);
    expect(stop.signal.aborted).toBe(true);
    const ids = standIns.containersOf(s);
    expect(ids).toHaveLength(1);
    expect(ids[0]).not.toBe(oldId);
    expect(inspect(ids[0]!)).toMatchObject({ State: { Status: "running" }, HostConfig: { OomScoreAdj: real.oomScoreAdj } });
  });
});

function inspectLabels(id: string): Record<string, string> {
  return (JSON.parse(docker("inspect", id).stdout)[0] as { Config: { Labels: Record<string, string> } }).Config.Labels;
}
