import { describe, expect, it } from "vitest";
import { HOURLY_NAME, type HourlyBackup, hourlyToPrune } from "./retention";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const REF = Date.parse("2027-01-10T12:41:00Z");

const nameAt = (ms: number) => `hourly-${new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z")}-abcdef012345.dump`;
const copy = (ms: number, o: Partial<HourlyBackup> = {}): HourlyBackup => ({ name: nameAt(ms), at: new Date(ms), checked: true, restored: false, ...o });
const kept = (all: readonly HourlyBackup[]) => {
  const gone = new Set(hourlyToPrune(all));
  return all.map((b) => b.name).filter((n) => !gone.has(n));
};

describe("hourly retention: 24 hourly and 7 daily", () => {
  it("keeps the 24 hours up to the newest copy, and the last copy of each of 7 days", () => {
    const all = Array.from({ length: 10 * 24 }, (_, i) => copy(REF - i * HOUR));
    const hourly = all.slice(0, 24).map((b) => b.name);
    // Today's and yesterday's last copies are among the 24; the five days before add one each, their 23:41.
    const daily = ["08", "07", "06", "05", "04"].map((d) => nameAt(Date.parse(`2027-01-${d}T23:41:00Z`)));
    expect(kept(all).sort()).toEqual([...hourly, ...daily].sort());
  });

  it("keeps one copy of an hour, the newest", () => {
    const older = copy(REF - 5 * 60_000);
    expect(hourlyToPrune([copy(REF), older])).toEqual([older.name]);
  });

  it("after a week with no copies, drops what is too old but never the newest restored one", () => {
    const old = [copy(REF - 9 * DAY, { restored: true }), copy(REF - 9 * DAY - HOUR), copy(REF - 8 * DAY)];
    expect(hourlyToPrune([...old, copy(REF)]).sort()).toEqual([old[1]!.name, old[2]!.name].sort());
  });

  it("drops nothing while no newer copy exists, however old the copies are", () => {
    const week = Array.from({ length: 24 }, (_, i) => copy(REF - 30 * DAY - i * HOUR));
    expect(hourlyToPrune(week)).toEqual([]);
  });

  it("drops nothing at all when no copy is checked", () => {
    const all = Array.from({ length: 60 }, (_, i) => copy(REF - i * DAY, { checked: false }));
    expect(hourlyToPrune(all)).toEqual([]);
  });

  it("drops a copy with no check file only once it is an hour older than the newest checked one", () => {
    const newer = copy(REF + 60_000, { checked: false });
    const recent = copy(REF - 10 * 60_000, { checked: false });
    const stale = copy(REF - HOUR, { checked: false });
    expect(hourlyToPrune([newer, copy(REF), recent, stale])).toEqual([stale.name]);
  });

  it("never names a file that is not an hourly copy", () => {
    const foreign = ["prod-20260101T000000Z-abcdef012345.dump", "notes.txt", "runs.tsv", `../${nameAt(REF - 40 * DAY)}`, `${nameAt(REF - 40 * DAY)}.partial`, `${nameAt(REF - 40 * DAY)}.json`];
    const all = [copy(REF), ...foreign.map((name) => ({ ...copy(REF - 40 * DAY), name }))];
    expect(hourlyToPrune(all)).toEqual([]);
  });

  it("over 500 generated histories, never names the newest checked or restored copy", () => {
    let seed = 72;
    const random = () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
    let deleted = 0;
    for (let history = 0; history < 500; history++) {
      const checkedShare = history % 10 === 0 ? 0 : random();
      let at = REF;
      const all: HourlyBackup[] = [];
      for (let i = Math.floor(random() * 120); i > 0; i--) {
        at -= 1_000 + Math.floor(random() * (random() < 0.9 ? 2 * HOUR : 4 * DAY));
        const checked = random() < checkedShare;
        all.push(copy(at, { checked, restored: checked && random() < 0.05 }));
      }
      all.sort(() => random() - 0.5);
      const gone = hourlyToPrune(all);
      deleted += gone.length;
      const newest = (ok: (b: HourlyBackup) => boolean) => all.filter(ok).sort((a, b) => b.at.getTime() - a.at.getTime())[0];
      const checked = newest((b) => b.checked);
      if (!checked) expect(gone).toEqual([]);
      else expect(gone).not.toContain(checked.name);
      const restored = newest((b) => b.restored);
      if (restored) expect(gone).not.toContain(restored.name);
      const left = all.filter((b) => !gone.includes(b.name));
      expect(left.filter((b) => b.checked).length).toBeLessThanOrEqual(24 + 7 + 1);
      expect(hourlyToPrune(left)).toEqual([]);
      for (const name of gone) expect(name).toMatch(HOURLY_NAME);
    }
    expect(deleted).toBeGreaterThan(1_000);
  });
});
