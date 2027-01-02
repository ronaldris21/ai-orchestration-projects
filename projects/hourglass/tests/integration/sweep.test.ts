import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import { type DbOwner, type ThrowawayDb, createThrowawayDb, sweepOrphanDbs } from "../../scripts/lib/db";
import { sweepRehearsalDbs } from "../../scripts/lib/deploy/database";
import { rehearsalDbName } from "../../scripts/lib/deploy/history";
import { readEnvFile } from "../../scripts/lib/env";
import { HOST } from "../../scripts/lib/proc";

const admin = postgres(readEnvFile("testing").DATABASE_URL ?? "", { max: 1, onnotice: () => {} });
const made: ThrowawayDb[] = [];
const THREE_HOURS_LATER = Date.now() + 3 * 3600_000;

afterAll(async () => {
  for (const db of made) await db.drop(); // drop survivors; already-dropped ones are a no-op ("if exists")
  await admin.end();
});

/** A pid that certainly isn't running: a child that has already exited. */
function deadPid(): number {
  return Number(spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"]).stdout.toString());
}

async function setOwner(name: string, owner: DbOwner | null) {
  const text = owner ? `'${JSON.stringify(owner)}'` : "null";
  await admin.unsafe(`comment on database "${name}" is ${text}`);
}

async function exists(name: string): Promise<boolean> {
  const rows = await admin`select 1 from pg_database where datname = ${name}`;
  return rows.length === 1;
}

async function fresh(): Promise<ThrowawayDb> {
  const db = await createThrowawayDb("preview");
  made.push(db);
  return db;
}

describe("orphan sweep on the real testing server", () => {
  it("drops only old databases with no connections and no live owner", async () => {
    const dead: DbOwner = { owner: "hourglass-throwaway", pid: deadPid(), host: HOST, createdAt: new Date().toISOString() };
    const liveOwner = await fresh(); // owner = this test process, alive
    const orphan = await fresh();
    await setOwner(orphan.name, dead);
    const busy = await fresh();
    await setOwner(busy.name, dead);
    const unowned = await fresh();
    await setOwner(unowned.name, null);

    const conn = postgres(busy.url, { max: 1, onnotice: () => {} });
    try {
      await conn`select 1`; // an open session, like a running preview server
      // Pretend it is three hours later, so every one of these is past the 2 h cutoff.
      const result = await sweepOrphanDbs({ now: THREE_HOURS_LATER, only: [liveOwner.name, orphan.name, busy.name, unowned.name] });
      console.log(`sweep: dropped ${JSON.stringify(result.dropped)}; kept ${JSON.stringify(result.kept)}`);

      expect(result.dropped).toEqual([orphan.name]);
      expect(await exists(orphan.name)).toBe(false);
      expect(await exists(liveOwner.name)).toBe(true);
      expect(await exists(busy.name)).toBe(true);
      expect(await exists(unowned.name)).toBe(true);
      // The open session survived the sweep untouched.
      expect((await conn`select 1 as ok`)[0]?.ok).toBe(1);
    } finally {
      await conn.end();
    }

    // Without an owner record, a database is only swept past the 24 h cutoff.
    const later = await sweepOrphanDbs({ now: Date.now() + 25 * 3600_000, only: [unowned.name] });
    expect(later.dropped).toEqual([unowned.name]);
    // CLK-90: each DROP DATABASE waits for a server-wide checkpoint; 8 s alone, worst 148 s with 8 parallel full suites (133 to 148 s over 8 runs), x1.5 headroom.
  }, 225_000);
});

describe("orphan sweep and a reused owner pid (CLK-173)", () => {
  it("drops a database whose owner pid is alive but started at another time, and keeps one whose start time matches", async () => {
    const stranger: DbOwner = { owner: "hourglass-throwaway", pid: process.pid, host: HOST, createdAt: new Date().toISOString(), pidStart: "Thu Jan  1 00:00:00 1970" };
    const reused = await fresh();
    await setOwner(reused.name, stranger);
    const genuine = await fresh(); // created by this process: its owner record carries this process's real start time

    const result = await sweepOrphanDbs({ now: THREE_HOURS_LATER, only: [reused.name, genuine.name] });

    expect(result.dropped).toEqual([reused.name]);
    expect(result.kept).toEqual([{ name: genuine.name, reason: `owner pid ${process.pid} alive` }]);
    expect(await exists(reused.name)).toBe(false);
    expect(await exists(genuine.name)).toBe(true);
  }, 225_000);
});

describe("orphan sweep and run roles (CLK-85)", () => {
  it("drops an old role whose database is gone, and keeps one that is young or whose database exists", async () => {
    const live = await fresh();
    const hex = randomBytes(3).toString("hex");
    const gone = `ci_${Date.now() - 3 * 3600_000}_${hex}`;
    const young = `ci_${Date.now()}_${hex}`;
    const sha = "012345678901"; // all digits, so a sweep that reads its age from the commit gets it wrong
    const goneCopy = rehearsalDbName(sha, Date.now() - 3 * 3600_000);
    const youngCopy = rehearsalDbName(sha);
    const names = [live.name, gone, young, goneCopy, youngCopy];
    for (const name of names) await admin.unsafe(`create role "${name}_app" login`);
    try {
      const result = await sweepOrphanDbs({ only: names });
      expect(result.dropped).toEqual([]);
      expect(result.droppedRoles.sort()).toEqual([`${gone}_app`, `${goneCopy}_app`]);
      const kept = await admin<{ rolname: string }[]>`select rolname::text from pg_roles where rolname in ${admin(names.map((n) => `${n}_app`))}`;
      expect(kept.map((r) => r.rolname).sort()).toEqual([`${live.name}_app`, `${young}_app`, `${youngCopy}_app`].sort());
    } finally {
      for (const name of names) await admin.unsafe(`drop role if exists "${name}_app"`);
    }
  });
});

describe("rehearsal sweep and the copy's login (CLK-104)", () => {
  it("takes the login of a killed run's copy with it, and no login of a live copy or of anything else", async () => {
    const [dead, live] = [rehearsalDbName("0123456789ab"), rehearsalDbName("0123456789ab")];
    const hex = randomBytes(3).toString("hex");
    // Named nearly like a copy's login: a served app's, and one of a database this code did not make.
    const others = [`hourglass_app_0123456789ab_${hex}`, `rehearsal_${hex}_app`];
    const roles = [`${dead}_app`, `${live}_app`, ...others];
    const record = (pid: number) => JSON.stringify({ owner: "hourglass-throwaway", pid, host: HOST, createdAt: "" } satisfies DbOwner);
    try {
      for (const [name, pid] of [[dead, deadPid()], [live, process.pid]] as const) {
        await admin.unsafe(`create database "${name}"`);
        await admin.unsafe(`comment on database "${name}" is '${record(pid)}'`);
      }
      for (const role of roles) await admin.unsafe(`create role "${role}" login`);
      const swept = await sweepRehearsalDbs();
      expect(swept.dropped).toContain(dead);
      expect(swept.live).toContain(live);
      const left = await admin<{ rolname: string }[]>`select rolname::text from pg_roles where rolname in ${admin(roles)}`;
      expect(left.map((r) => r.rolname).sort()).toEqual([`${live}_app`, ...others].sort());
    } finally {
      for (const name of [dead, live]) await admin.unsafe(`drop database if exists "${name}" with (force)`);
      for (const role of roles) await admin.unsafe(`drop role if exists "${role}"`);
    }
  }, 225_000);
});
