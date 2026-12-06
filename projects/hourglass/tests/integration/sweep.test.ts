import { spawnSync } from "node:child_process";
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import { type DbOwner, type ThrowawayDb, createThrowawayDb, sweepOrphanDbs } from "../../scripts/lib/db";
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
