import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import { type DbOwner, createThrowawayDb, parseOwner, sweepOrphanDbs } from "../../scripts/lib/db";
import { PROJECT_ROOT, readEnvFile } from "../../scripts/lib/env";
import { somethingListens } from "../../scripts/lib/ports";
import { PreviewRecord, previewStatePath, stopPreview } from "../../scripts/lib/preview";
import { HOST, liveness, readIdent } from "../../scripts/lib/proc";

const FIXTURE = join(import.meta.dirname, "fixtures", "preview-supervisor.ts");
const admin = postgres(readEnvFile("testing").DATABASE_URL ?? "", { max: 1, onnotice: () => {} });
const roots: string[] = [];
const children: ChildProcess[] = [];
const dbs: { drop: () => Promise<void> }[] = [];
const hex = () => Math.random().toString(16).slice(2, 8);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const SWEEP_LOCK = `preview-stop-test-${process.pid}-${Math.random().toString(16).slice(2, 8)}`;
const UNIX_EPOCH_START = "Thu Jan  1 00:00:00 1970";
const BACKSTOP_MS = 240_000;

afterAll(async () => {
  for (const root of roots) await stopPreview({ root, branch: "a", isAgent: false, log: () => {}, sweepLock: SWEEP_LOCK }).catch(() => {});
  for (const c of children) if (c.exitCode === null && c.signalCode === null) c.kill("SIGKILL");
  for (const db of dbs) await db.drop();
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  await admin.end();
});

const newRoot = () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "clk173-")));
  roots.push(root);
  return root;
};

const exists = async (name: string) => (await admin`select 1 from pg_database where datname = ${name}`).length === 1;
const deadPid = () => Number(spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"]).stdout.toString());
const readPidfile = (root: string, branch: string) => PreviewRecord.parse(JSON.parse(readFileSync(previewStatePath(root, branch), "utf8")));

type Started = { child: ChildProcess; root: string; branch: string; rec: PreviewRecord; exited: Promise<number | null> };

async function startPreview(root: string, branch: string, startedBy: "agent" | "human" = "agent"): Promise<Started> {
  const env: NodeJS.ProcessEnv = { ...process.env };
  if (startedBy === "agent") env.CLAUDECODE = "1";
  else delete env.CLAUDECODE;
  const child = spawn(process.execPath, ["--import", "tsx", FIXTURE, root, branch], { env, stdio: ["ignore", "pipe", "pipe"] });
  children.push(child);
  let output = "";
  child.stdout?.on("data", (c: Buffer) => (output += c.toString()));
  child.stderr?.on("data", (c: Buffer) => (output += c.toString()));
  const exited = new Promise<number | null>((resolve) => child.once("exit", (code) => resolve(code)));
  const until = Date.now() + 120_000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`the fixture preview exited early (${child.exitCode}): ${output.slice(-1500)}`);
    if (Date.now() > until) throw new Error(`the fixture preview was not ready: ${output.slice(-1500)}`);
    if (existsSync(previewStatePath(root, branch))) {
      const rec = readPidfile(root, branch);
      if (rec.phase === "ready") return { child, root, branch, rec, exited };
    }
    await sleep(100);
  }
}

const stop = (root: string, branch: string, isAgent = true) => {
  const lines: string[] = [];
  return stopPreview({ root, branch, isAgent, log: (l) => lines.push(l), sweepLock: SWEEP_LOCK }).then((code) => ({ code, text: lines.join("\n") }));
};

async function orphanDb(root: string, branch: string): Promise<string> {
  const db = await createThrowawayDb("preview");
  dbs.push(db);
  const owner: DbOwner = { owner: "hourglass-throwaway", pid: deadPid(), host: HOST, createdAt: new Date().toISOString(), worktree: root, branch };
  await admin.unsafe(`comment on database "${db.name}" is '${JSON.stringify(owner)}'`);
  return db.name;
}

describe("preview pidfile (AC 1)", () => {
  it("records both processes, the port and the database, and tags the database with its worktree and branch", async () => {
    const root = newRoot();
    const p = await startPreview(root, "a");
    const rec = p.rec;
    expect(rec.supervisor.pid).toBe(p.child.pid);
    expect(liveness(rec.supervisor)).toBe("ours");
    expect(rec.server && liveness(rec.server)).toBe("ours");
    expect(rec.port).toBeGreaterThanOrEqual(3300);
    expect(rec.worktree).toBe(root);
    expect(rec.startedBy).toBe("agent");
    const [row] = await admin`select shobj_description(oid, 'pg_database') as comment from pg_database where datname = ${rec.db ?? ""}`;
    expect(parseOwner(row?.comment ?? null)).toMatchObject({ pid: p.child.pid, worktree: root, branch: "a", pidStart: rec.supervisor.start });
    await stop(root, "a");
  }, BACKSTOP_MS);

  it("Ctrl-C (SIGINT) stops the server, drops the database, removes the pidfile and exits 130", async () => {
    const root = newRoot();
    const p = await startPreview(root, "a");
    const port = p.rec.port ?? 0;
    p.child.kill("SIGINT");
    expect(await p.exited).toBe(130);
    expect(existsSync(previewStatePath(root, "a"))).toBe(false);
    expect(await exists(p.rec.db ?? "")).toBe(false);
    expect(await somethingListens(port)).toBe(false);
  }, BACKSTOP_MS);

  it("a second preview for the same worktree and branch is refused and names the running one", async () => {
    const root = newRoot();
    const first = await startPreview(root, "a");
    const second = spawnSync(process.execPath, ["--import", "tsx", FIXTURE, root, "a"], { encoding: "utf8", env: process.env, timeout: 120_000 });
    expect(second.status).toBe(1);
    expect(second.stderr).toContain(`pid ${first.child.pid}`);
    expect(liveness(first.rec.supervisor)).toBe("ours");
    await stop(root, "a");
  }, BACKSTOP_MS);
});

describe("preview --stop (AC 2, 3, 5)", () => {
  it("the real CLI stops the preview of the named branch: process gone, port free, database dropped, pidfile deleted", async () => {
    const branch = `clk173-test-${hex()}`;
    const p = await startPreview(PROJECT_ROOT, branch);
    const { rec } = p;
    const cli = spawnSync(process.execPath, ["--import", "tsx", "scripts/pipeline.ts", "preview", "--stop", branch], { cwd: PROJECT_ROOT, encoding: "utf8", timeout: 200_000, env: { ...process.env, HOURGLASS_SWEEP_LOCK: SWEEP_LOCK } });
    expect(cli.status, cli.stdout + cli.stderr).toBe(0);
    expect(liveness(rec.supervisor)).not.toBe("ours");
    expect(rec.server && liveness(rec.server)).not.toBe("ours");
    expect(await somethingListens(rec.port ?? 0)).toBe(false);
    expect(await exists(rec.db ?? "")).toBe(false);
    expect(existsSync(previewStatePath(PROJECT_ROOT, branch))).toBe(false);
  }, BACKSTOP_MS);

  it("stops only the named branch's preview when two run in one worktree", async () => {
    const root = newRoot();
    const a = await startPreview(root, "a");
    const b = await startPreview(root, "b");
    const bFile = readFileSync(previewStatePath(root, "b"), "utf8");

    expect((await stop(root, "a")).code).toBe(0);

    expect(liveness(a.rec.supervisor)).not.toBe("ours");
    expect(await exists(a.rec.db ?? "")).toBe(false);
    const health = await fetch(`${b.rec.url}/api/health`);
    expect(health.status).toBe(200);
    expect(await exists(b.rec.db ?? "")).toBe(true);
    expect(liveness(b.rec.supervisor)).toBe("ours");
    expect(readFileSync(previewStatePath(root, "b"), "utf8")).toBe(bFile);
    expect((await stop(root, "b")).code).toBe(0);
  }, BACKSTOP_MS);

  it("a running preview's database is kept by the orphan sweep, however old", async () => {
    const root = newRoot();
    const p = await startPreview(root, "a");
    const result = await sweepOrphanDbs({ maxAgeMs: -1, only: [p.rec.db ?? ""] });
    expect(result.dropped).toEqual([]);
    expect(result.kept[0]?.reason).toMatch(/alive|in use/);
    await stop(root, "a");
  }, BACKSTOP_MS);

  it("a new preview is refused while a SIGKILLed supervisor's server still runs, so its record is not lost", async () => {
    const root = newRoot();
    const p = await startPreview(root, "a");
    p.child.kill("SIGKILL");
    await p.exited;
    const again = spawnSync(process.execPath, ["--import", "tsx", FIXTURE, root, "a"], { encoding: "utf8", env: process.env, timeout: 120_000 });
    expect(again.status).toBe(1);
    expect(again.stderr).toContain("already running");
    expect(readPidfile(root, "a").server?.pid).toBe(p.rec.server?.pid);
    expect((await stop(root, "a")).code).toBe(0);
    expect(await exists(p.rec.db ?? "")).toBe(false);
  }, BACKSTOP_MS);

  it("after its supervisor was SIGKILLed, stops the orphaned server and drops the database", async () => {
    const root = newRoot();
    const p = await startPreview(root, "a");
    p.child.kill("SIGKILL");
    await p.exited;
    expect(p.rec.server && liveness(p.rec.server)).toBe("ours");

    const { code, text } = await stop(root, "a");

    expect(code, text).toBe(0);
    expect(p.rec.server && liveness(p.rec.server)).not.toBe("ours");
    expect(await somethingListens(p.rec.port ?? 0)).toBe(false);
    expect(await exists(p.rec.db ?? "")).toBe(false);
    expect(existsSync(previewStatePath(root, "a"))).toBe(false);
  }, BACKSTOP_MS);
});

describe("preview --stop is idempotent and signals nothing it does not own (AC 4)", () => {
  it("with no pidfile it says so and exits 0", async () => {
    const { code, text } = await stop(newRoot(), "a");
    expect(code).toBe(0);
    expect(text).toContain("no preview");
  });

  it("with a stale pidfile it exits 0, drops the orphaned database for the branch and deletes the pidfile", async () => {
    const root = newRoot();
    const dead = deadPid();
    const gone = { pid: dead, start: UNIX_EPOCH_START, command: "node server.js" };
    const orphan = await orphanDb(root, "c");
    mkdirSync(dirname(previewStatePath(root, "c")), { recursive: true });
    writeFileSync(
      previewStatePath(root, "c"),
      JSON.stringify({ v: 1, branch: "c", worktree: root, host: HOST, startedBy: "agent", phase: "ready", supervisor: gone, server: gone, createdAt: new Date().toISOString() }),
    );

    const { code, text } = await stop(root, "c");

    expect(code, text).toBe(0);
    expect(await exists(orphan)).toBe(false);
    expect(existsSync(previewStatePath(root, "c"))).toBe(false);
  }, BACKSTOP_MS);

  it("waits out a connection that a stopped server's backend is still closing, then drops the database", async () => {
    const root = newRoot();
    const gone = { pid: deadPid(), start: UNIX_EPOCH_START, command: "node server.js" };
    const orphan = await orphanDb(root, "g");
    const lingering = postgres(new URL(`/${orphan}`, readEnvFile("testing").DATABASE_URL ?? "").toString(), { max: 1, onnotice: () => {} });
    await lingering`select 1`;
    mkdirSync(dirname(previewStatePath(root, "g")), { recursive: true });
    writeFileSync(
      previewStatePath(root, "g"),
      JSON.stringify({ v: 1, branch: "g", worktree: root, host: HOST, startedBy: "agent", phase: "ready", supervisor: gone, server: gone, createdAt: new Date().toISOString() }),
    );
    const closing = sleep(400).then(() => lingering.end());

    const { code, text } = await stop(root, "g");
    await closing;

    expect(code, text).toBe(0);
    expect(await exists(orphan)).toBe(false);
    expect(existsSync(previewStatePath(root, "g"))).toBe(false);
  }, BACKSTOP_MS);

  it("never signals a process that reused a recorded pid, and still drops the orphaned database", async () => {
    const root = newRoot();
    const decoy = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    children.push(decoy);
    let real = readIdent(decoy.pid ?? 0);
    while (typeof real !== "object" || real === null || !real.command.includes("setInterval")) {
      if (decoy.exitCode !== null || decoy.signalCode !== null) throw new Error("the decoy exited early");
      await sleep(20);
      real = readIdent(decoy.pid ?? 0);
    }
    const forged = { pid: real.pid, start: UNIX_EPOCH_START, command: real.command };
    const orphan = await orphanDb(root, "d");
    mkdirSync(dirname(previewStatePath(root, "d")), { recursive: true });
    writeFileSync(
      previewStatePath(root, "d"),
      JSON.stringify({ v: 1, branch: "d", worktree: root, host: HOST, startedBy: "agent", phase: "ready", supervisor: forged, server: forged, createdAt: new Date().toISOString() }),
    );

    const { code, text } = await stop(root, "d");

    expect(code, text).toBe(0);
    expect(decoy.exitCode).toBeNull();
    expect(decoy.signalCode).toBeNull();
    expect(readIdent(real.pid)).toMatchObject({ pid: real.pid });
    expect(await exists(orphan)).toBe(false);
    expect(existsSync(previewStatePath(root, "d"))).toBe(false);
  }, BACKSTOP_MS);
});

describe("preview --stop refusals (AC 4)", () => {
  it("an agent cannot stop a preview the owner started", async () => {
    const root = newRoot();
    const p = await startPreview(root, "a", "human");
    const before = readFileSync(previewStatePath(root, "a"), "utf8");

    const { code, text } = await stop(root, "a", true);

    expect(code).toBe(1);
    expect(text).toContain("started by the owner");
    expect(liveness(p.rec.supervisor)).toBe("ours");
    expect(await somethingListens(p.rec.port ?? 0)).toBe(true);
    expect(await exists(p.rec.db ?? "")).toBe(true);
    expect(readFileSync(previewStatePath(root, "a"), "utf8")).toBe(before);
    expect((await stop(root, "a", false)).code).toBe(0);
  }, BACKSTOP_MS);

  it("a pidfile copied into another worktree is refused and the original preview is untouched", async () => {
    const r1 = newRoot();
    const r2 = newRoot();
    const p = await startPreview(r1, "a");
    mkdirSync(dirname(previewStatePath(r2, "a")), { recursive: true });
    copyFileSync(previewStatePath(r1, "a"), previewStatePath(r2, "a"));

    const { code, text } = await stop(r2, "a");

    expect(code).toBe(1);
    expect(text).toContain("another worktree");
    expect(liveness(p.rec.supervisor)).toBe("ours");
    expect(await exists(p.rec.db ?? "")).toBe(true);
    expect(await somethingListens(p.rec.port ?? 0)).toBe(true);
    await stop(r1, "a");
  }, BACKSTOP_MS);

  it("a forged pidfile that names another preview's database cannot make --stop drop it", async () => {
    const r1 = newRoot();
    const r2 = newRoot();
    const live = await startPreview(r1, "a");
    const victim = await orphanDb(r1, "f");
    const sameWorktreeOtherBranch = await orphanDb(r2, "other");
    const gone = { pid: deadPid(), start: UNIX_EPOCH_START, command: "node server.js" };
    mkdirSync(dirname(previewStatePath(r2, "f")), { recursive: true });
    writeFileSync(
      previewStatePath(r2, "f"),
      JSON.stringify({ v: 1, branch: "f", worktree: r2, host: HOST, startedBy: "agent", phase: "starting", supervisor: gone, db: victim, createdAt: new Date().toISOString() }),
    );

    const { code, text } = await stop(r2, "f");

    expect(code, text).toBe(0);
    expect(await exists(victim)).toBe(true);
    expect(await exists(sameWorktreeOtherBranch)).toBe(true);
    expect(await exists(live.rec.db ?? "")).toBe(true);
    expect(liveness(live.rec.supervisor)).toBe("ours");
    await stop(r1, "a");
  }, BACKSTOP_MS);
});
