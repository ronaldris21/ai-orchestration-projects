import { randomBytes } from "node:crypto";
import postgres from "postgres";
import { describe, expect, it } from "vitest";
import type { DbOwner } from "../../scripts/lib/db";
import { envUrl, lockHeldByThisProcess, rehearsalSweepDecision } from "../../scripts/lib/deploy/database";
import { acquireLock } from "../../scripts/lib/lock";
import { HOST } from "../../scripts/lib/proc";

const uniqueName = () => `test-${randomBytes(4).toString("hex")}`;

describe("deploy lock ownership check", () => {
  it("sees the lock lock.ts takes, and stops seeing it after release", async () => {
    const name = uniqueName();
    expect(await lockHeldByThisProcess(name)).toBe(false);
    const lock = await acquireLock(name);
    expect(await lockHeldByThisProcess(name)).toBe(true);
    await lock.release();
    expect(await lockHeldByThisProcess(name)).toBe(false);
  });

  it("reports the lock lost when its connection is killed", async () => {
    const name = uniqueName();
    const lock = await acquireLock(name);
    const sql = postgres(envUrl("testing"), { max: 1, onnotice: () => {} });
    try {
      await sql`select pg_terminate_backend(pid) from pg_stat_activity where application_name = ${`hglock ${name} pid=${process.pid}@${HOST}`.slice(0, 63)}`;
    } finally {
      await sql.end();
    }
    expect(await lockHeldByThisProcess(name)).toBe(false);
    await lock.release().catch(() => {});
  });
});

describe("rehearsal sweep decision", () => {
  const owner = (o: Partial<DbOwner> = {}): DbOwner => ({ owner: "hourglass-throwaway", pid: 4242, host: HOST, createdAt: "2026-12-05T00:00:00Z", ...o });
  const alive = (o: DbOwner) => o.pid === 4242;

  it("keeps a copy whose ownership lock is held", () => {
    expect(rehearsalSweepDecision({ lockFree: false, owner: null }, alive)).not.toBe("drop");
  });
  it("keeps a copy whose owner pid is alive", () => {
    expect(rehearsalSweepDecision({ lockFree: true, owner: owner() }, alive)).toMatch(/alive/);
  });
  it("keeps a copy owned by another host", () => {
    expect(rehearsalSweepDecision({ lockFree: true, owner: owner({ host: "elsewhere" }) }, alive)).toMatch(/another host/);
  });
  it("drops a copy whose owner is gone, or that has no owner record", () => {
    expect(rehearsalSweepDecision({ lockFree: true, owner: owner({ pid: 1 }) }, alive)).toBe("drop");
    expect(rehearsalSweepDecision({ lockFree: true, owner: null }, alive)).toBe("drop");
  });
});
