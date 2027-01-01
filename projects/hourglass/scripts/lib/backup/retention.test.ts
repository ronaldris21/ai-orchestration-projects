import { describe, expect, it } from "vitest";
import { HOURLY_NAME, type HourlyBackup, hourlyToPrune } from "./retention";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const REF = Date.parse("2027-01-10T12:41:00Z");
const NOW = new Date(REF);

const nameAt = (ms: number) => `hourly-${new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z")}-abcdef012345.dump`;
const copy = (ms: number, o: Partial<HourlyBackup> = {}): HourlyBackup => ({ name: nameAt(ms), at: new Date(ms), checked: true, restored: false, ...o });
const kept = (all: readonly HourlyBackup[]) => {
  const gone = new Set(hourlyToPrune(all, NOW));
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

  it("above the minimum, keeps one copy of an hour, the newest", () => {
    // 24 runs by hand in the last hour fill the minimum; the hour three hours back still keeps one of its two.
    const minimum = Array.from({ length: 24 }, (_, i) => copy(REF - i * 60_000));
    const newer = copy(REF - 3 * HOUR);
    const older = copy(REF - 3 * HOUR - 60_000);
    expect(hourlyToPrune([...minimum, newer, older], NOW)).toEqual([older.name]);
  });

  it("after a week with no copies, drops nothing while newer copies have not taken the old ones' place", () => {
    const old = [copy(REF - 9 * DAY), copy(REF - 9 * DAY - HOUR), copy(REF - 8 * DAY)];
    expect(hourlyToPrune([...old, copy(REF)], NOW)).toEqual([]);
  });

  it("once seven newer days exist, drops what is too old but never the newest restored one", () => {
    const old = [copy(REF - 20 * DAY, { restored: true }), copy(REF - 20 * DAY - HOUR), copy(REF - 19 * DAY)];
    const newer = Array.from({ length: 8 * 24 }, (_, i) => copy(REF - i * HOUR));
    const gone = hourlyToPrune([...old, ...newer], NOW);
    expect(gone).toEqual(expect.arrayContaining([old[1]!.name, old[2]!.name]));
    expect(gone).not.toContain(old[0]!.name);
  });

  /** What the folder holds after days of hourly runs: 24 hours and the last copy of the five days before. */
  const steady = () => {
    const all = Array.from({ length: 10 * 24 }, (_, i) => copy(REF - i * HOUR));
    const gone = new Set(hourlyToPrune(all, NOW));
    return all.filter((b) => !gone.has(b.name));
  };

  it("with the clock 30 days ahead, the new copy takes one place, not all of them", () => {
    const before = steady();
    const jumped = copy(REF + 30 * DAY);
    const gone = hourlyToPrune([...before, jumped], jumped.at);
    expect(gone).not.toContain(jumped.name);
    expect(gone.length).toBeLessThanOrEqual(2);
  });

  it("leaves copies dated later than now alone, and does not count them", () => {
    const past = [...steady(), copy(REF - 30 * DAY)];
    const later = Array.from({ length: 30 }, (_, i) => copy(REF + 30 * DAY + i * HOUR, { restored: i === 0 }));
    expect(hourlyToPrune([...past, ...later], NOW)).toEqual([past.at(-1)!.name]);
  });

  it("does not let a name with no date decide anything", () => {
    const undated = { ...copy(REF), name: "hourly-20271301T004100Z-abcdef012345.dump", at: new Date(Number.NaN) };
    const all = [...steady(), copy(REF - 30 * DAY)];
    expect(hourlyToPrune([undated, ...all], NOW)).toEqual([all.at(-1)!.name]);
  });

  it("drops nothing while no newer copy exists, however old the copies are", () => {
    const week = Array.from({ length: 24 }, (_, i) => copy(REF - 30 * DAY - i * HOUR));
    expect(hourlyToPrune(week, NOW)).toEqual([]);
  });

  it("drops nothing at all when no copy is checked", () => {
    const all = Array.from({ length: 60 }, (_, i) => copy(REF - i * DAY, { checked: false }));
    expect(hourlyToPrune(all, NOW)).toEqual([]);
  });

  it("drops a copy with no check file only once it is an hour older than the newest checked one", () => {
    const newer = copy(REF + 60_000, { checked: false });
    const recent = copy(REF - 10 * 60_000, { checked: false });
    const stale = copy(REF - HOUR, { checked: false });
    expect(hourlyToPrune([newer, copy(REF), recent, stale], NOW)).toEqual([stale.name]);
  });

  it("never names a file that is not an hourly copy", () => {
    const foreign = ["prod-20260101T000000Z-abcdef012345.dump", "notes.txt", "runs.tsv", `../${nameAt(REF - 40 * DAY)}`, `${nameAt(REF - 40 * DAY)}.partial`, `${nameAt(REF - 40 * DAY)}.json`];
    const all = [copy(REF), ...foreign.map((name) => ({ ...copy(REF - 40 * DAY), name }))];
    expect(hourlyToPrune(all, NOW)).toEqual([]);
  });

  it("over 500 generated histories and clocks, never goes under the minimum or names a protected copy", () => {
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
      // Every third history asks at a wrong time: anywhere from a month behind to a month ahead.
      const now = new Date(history % 3 === 0 ? REF + Math.floor((random() - 0.5) * 60 * DAY) : REF);
      const gone = hourlyToPrune(all, now);
      deleted += gone.length;
      const past = all.filter((b) => b.at <= now);
      const good = past.filter((b) => b.checked);
      const goodLeft = good.filter((b) => !gone.includes(b.name));
      const days = (list: HourlyBackup[]) => new Set(list.map((b) => Math.floor(b.at.getTime() / DAY))).size;
      expect(goodLeft.length).toBeGreaterThanOrEqual(Math.min(good.length, 24));
      expect(days(goodLeft)).toBeGreaterThanOrEqual(Math.min(days(good), 7));
      for (const b of all) if (b.at > now) expect(gone).not.toContain(b.name);
      const newest = (ok: (b: HourlyBackup) => boolean) => past.filter(ok).sort((a, b) => b.at.getTime() - a.at.getTime())[0];
      const checked = newest((b) => b.checked);
      if (!checked) expect(gone).toEqual([]);
      else expect(gone).not.toContain(checked.name);
      const restored = newest((b) => b.restored);
      if (restored) expect(gone).not.toContain(restored.name);
      const left = all.filter((b) => !gone.includes(b.name));
      // The 24 newest, one of each hour under 24 h, one of each of 7 days, and the newest restored one.
      expect(goodLeft.length).toBeLessThanOrEqual(24 + 24 + 7 + 1);
      expect(hourlyToPrune(left, now)).toEqual([]);
      for (const name of gone) expect(name).toMatch(HOURLY_NAME);
    }
    expect(deleted).toBeGreaterThan(1_000);
  });
});
