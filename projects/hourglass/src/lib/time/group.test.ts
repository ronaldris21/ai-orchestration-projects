import { describe, expect, it } from "vitest";
import { formatDuration } from "./duration";
import { entryDurationSeconds, groupEntriesByWeekAndDay, type GroupableEntry } from "./group";
import type { WeekStart } from "../dates/zone";

type Entry = GroupableEntry & { id: string };

let n = 0;
/** Entry from ISO instants. Duration is derived from the timestamps unless given. */
function entry(start: string, end: string | null, durationSeconds?: number | null): Entry {
  return {
    id: `e${++n}`,
    startedAt: new Date(start),
    endedAt: end === null ? null : new Date(end),
    durationSeconds,
  };
}

const now = new Date("2026-12-05T18:00:00Z");
const opts = (timeZone: string, weekStartsOn: WeekStart = 1) => ({ timeZone, weekStartsOn, now });
const ids = (es: Entry[]) => es.map((e) => e.id);

describe("entryDurationSeconds", () => {
  it("prefers stored durationSeconds", () => {
    expect(entryDurationSeconds(entry("2026-12-05T10:00:00Z", "2026-12-05T11:00:00Z", 3000), now)).toBe(3000);
  });
  it("derives from timestamps when no duration is stored", () => {
    expect(entryDurationSeconds(entry("2026-12-05T10:00:00Z", "2026-12-05T11:30:05Z"), now)).toBe(5405);
    expect(entryDurationSeconds(entry("2026-12-05T10:00:00Z", "2026-12-05T11:30:05Z", null), now)).toBe(5405);
  });
  it("a running entry counts up to the injected now, in whole seconds", () => {
    expect(entryDurationSeconds(entry("2026-12-05T17:00:00Z", null), now)).toBe(3600);
    expect(entryDurationSeconds(entry("2026-12-05T17:59:58.900Z", null), now)).toBe(1);
  });
  it("a running entry ignores any stale stored duration", () => {
    expect(entryDurationSeconds(entry("2026-12-05T17:00:00Z", null, 5), now)).toBe(3600);
  });
  it("never goes negative (clock skew: start after now)", () => {
    expect(entryDurationSeconds(entry("2026-12-05T19:00:00Z", null), now)).toBe(0);
    expect(entryDurationSeconds(entry("2026-12-05T11:00:00Z", "2026-12-05T10:00:00Z"), now)).toBe(0);
  });
  it("a zero-length entry is 0", () => {
    expect(entryDurationSeconds(entry("2026-12-05T10:00:00Z", "2026-12-05T10:00:00Z"), now)).toBe(0);
  });
});

describe("groupEntriesByWeekAndDay", () => {
  it("returns [] for no entries", () => {
    expect(groupEntriesByWeekAndDay([], opts("UTC"))).toEqual([]);
  });

  it("3 × 20m on one day = 1:00:00, and the week total matches", () => {
    const rows = [
      entry("2026-12-02T09:00:00Z", "2026-12-02T09:20:00Z"),
      entry("2026-12-02T10:00:00Z", "2026-12-02T10:20:00Z"),
      entry("2026-12-02T11:00:00Z", "2026-12-02T11:20:00Z"),
    ];
    const [week] = groupEntriesByWeekAndDay(rows, opts("UTC"));
    expect(week.days).toHaveLength(1);
    expect(week.days[0].totalSeconds).toBe(3600);
    expect(formatDuration(week.days[0].totalSeconds, "full")).toBe("1:00:00");
    expect(week.totalSeconds).toBe(3600);
  });

  it("orders weeks, days and entries newest first, and totals add up exactly", () => {
    const a = entry("2026-12-05T08:00:00Z", "2026-12-05T08:10:00Z"); // Sat, week of Nov 30
    const b = entry("2026-12-05T12:00:00Z", "2026-12-05T12:20:00Z"); // Sat, later
    const c = entry("2026-12-01T09:00:00Z", "2026-12-01T09:30:00Z"); // Tue, same week
    const e = entry("2026-11-24T09:00:00Z", "2026-11-24T10:00:00Z"); // week of Nov 23
    const f = entry("2026-12-07T09:00:00Z", "2026-12-07T09:05:00Z"); // Mon, newer week
    const weeks = groupEntriesByWeekAndDay([a, e, c, f, b], opts("UTC"));
    expect(weeks.map((w) => w.weekStartDate)).toEqual(["2026-12-07", "2026-11-30", "2026-11-23"]);
    expect(weeks.map((w) => w.totalSeconds)).toEqual([300, 600 + 1200 + 1800, 3600]);
    const middle = weeks[1];
    expect(middle.days.map((x) => x.date)).toEqual(["2026-12-05", "2026-12-01"]);
    expect(ids(middle.days[0].entries)).toEqual([b.id, a.id]);
    expect(middle.days.map((x) => x.totalSeconds)).toEqual([1800, 1800]);
    for (const w of weeks) {
      expect(w.totalSeconds).toBe(w.days.reduce((s, x) => s + x.totalSeconds, 0));
    }
  });

  it("is order-independent: shuffled input groups the same", () => {
    const rows = [
      entry("2026-12-05T08:00:00Z", "2026-12-05T08:10:00Z"),
      entry("2026-12-01T09:00:00Z", "2026-12-01T09:30:00Z"),
      entry("2026-11-24T09:00:00Z", "2026-11-24T10:00:00Z"),
      entry("2026-12-07T09:00:00Z", "2026-12-07T09:05:00Z"),
    ];
    const forward = groupEntriesByWeekAndDay(rows, opts("UTC"));
    const backward = groupEntriesByWeekAndDay([...rows].reverse(), opts("UTC"));
    expect(backward).toEqual(forward);
  });

  it("does not mutate its input", () => {
    const rows = [entry("2026-12-05T08:00:00Z", "2026-12-05T08:10:00Z"), entry("2026-12-01T09:00:00Z", "2026-12-01T09:30:00Z")];
    const copy = [...rows];
    groupEntriesByWeekAndDay(rows, opts("UTC"));
    expect(rows).toEqual(copy);
  });

  describe("midnight-spanning entries belong to the local day of their start", () => {
    const cases: [string, string, string, string, string][] = [
      // label, start, end, tz, expected day
      ["23:30–00:30 local (UTC)", "2026-12-04T23:30:00Z", "2026-12-05T00:30:00Z", "UTC", "2026-12-04"],
      ["23:30–00:30 local (New York)", "2026-12-05T04:30:00Z", "2026-12-05T05:30:00Z", "America/New_York", "2026-12-04"],
      ["23:30–00:30 local (Kolkata)", "2026-12-04T18:00:00Z", "2026-12-04T19:00:00Z", "Asia/Kolkata", "2026-12-04"],
      ["23:30–00:30 local (Chatham, +13:45)", "2026-12-04T09:45:00Z", "2026-12-04T10:45:00Z", "Pacific/Chatham", "2026-12-04"],
      ["starting exactly at local midnight", "2026-12-05T05:00:00Z", "2026-12-05T06:00:00Z", "America/New_York", "2026-12-05"],
      ["ending exactly at local midnight", "2026-12-05T04:00:00Z", "2026-12-05T05:00:00Z", "America/New_York", "2026-12-04"],
    ];
    it.each(cases)("%s", (_l, start, end, tz, day) => {
      const [week] = groupEntriesByWeekAndDay([entry(start, end)], opts(tz));
      expect(week.days).toHaveLength(1);
      expect(week.days[0].date).toBe(day);
      expect(week.days[0].totalSeconds).toBe(3600); // whole entry counts on the start day
    });

    it("a spanning entry and a next-day entry stay on separate days", () => {
      const spanning = entry("2026-12-04T23:30:00Z", "2026-12-05T00:30:00Z");
      const next = entry("2026-12-05T09:00:00Z", "2026-12-05T09:15:00Z");
      const [week] = groupEntriesByWeekAndDay([spanning, next], opts("UTC"));
      expect(week.days.map((d) => [d.date, d.totalSeconds])).toEqual([
        ["2026-12-05", 900],
        ["2026-12-04", 3600],
      ]);
    });

    it("an entry running across a week boundary counts in the week of its start", () => {
      // Sunday 23:30–Monday 00:30 UTC, Monday week start
      const [week] = groupEntriesByWeekAndDay([entry("2026-12-06T23:30:00Z", "2026-12-07T00:30:00Z")], opts("UTC", 1));
      expect(week.weekStartDate).toBe("2026-11-30");
      expect(week.totalSeconds).toBe(3600);
    });
  });

  describe("time zones change which day and week an instant is in", () => {
    // 2026-12-06T03:00Z: Saturday evening in New York, Sunday morning UTC, Sunday 08:30 Kolkata
    const instant = entry("2026-12-06T03:00:00Z", "2026-12-06T04:00:00Z");
    it.each([
      ["America/New_York", 1, "2026-12-05", "2026-11-30"],
      ["America/New_York", 0, "2026-12-05", "2026-11-29"],
      ["UTC", 1, "2026-12-06", "2026-11-30"],
      ["UTC", 0, "2026-12-06", "2026-12-06"],
      ["Asia/Kolkata", 1, "2026-12-06", "2026-11-30"],
      ["Asia/Kolkata", 0, "2026-12-06", "2026-12-06"],
      ["Pacific/Auckland", 1, "2026-12-06", "2026-11-30"],
    ] as [string, WeekStart, string, string][])("%s, weekStartsOn %d → day %s in week %s", (tz, w, day, weekStart) => {
      const [week] = groupEntriesByWeekAndDay([instant], opts(tz, w));
      expect(week.days[0].date).toBe(day);
      expect(week.weekStartDate).toBe(weekStart);
    });
  });

  describe("Monday vs Sunday week starts split the same entries differently", () => {
    // Sat Dec 5, Sun Dec 6, Mon Dec 7 (UTC)
    const rows = () => [
      entry("2026-12-05T10:00:00Z", "2026-12-05T11:00:00Z"),
      entry("2026-12-06T10:00:00Z", "2026-12-06T12:00:00Z"),
      entry("2026-12-07T10:00:00Z", "2026-12-07T13:00:00Z"),
    ];
    it("Monday start: Sat+Sun together, Mon alone", () => {
      const weeks = groupEntriesByWeekAndDay(rows(), opts("UTC", 1));
      expect(weeks.map((w) => [w.weekStartDate, w.totalSeconds])).toEqual([
        ["2026-12-07", 3 * 3600],
        ["2026-11-30", 3 * 3600],
      ]);
    });
    it("Sunday start: Sat alone, Sun+Mon together", () => {
      const weeks = groupEntriesByWeekAndDay(rows(), opts("UTC", 0));
      expect(weeks.map((w) => [w.weekStartDate, w.totalSeconds])).toEqual([
        ["2026-12-06", 5 * 3600],
        ["2026-11-29", 1 * 3600],
      ]);
    });
  });

  describe("DST", () => {
    it("spring forward: 23h day has entries on both sides of the gap and the right week bounds", () => {
      const before = entry("2026-03-08T06:30:00Z", "2026-03-08T07:00:00Z"); // 01:30–02:00 EST
      const after = entry("2026-03-08T07:00:00Z", "2026-03-08T08:00:00Z"); // 03:00–04:00 EDT
      const [week] = groupEntriesByWeekAndDay([before, after], opts("America/New_York", 0));
      expect(week.days).toHaveLength(1);
      expect(week.days[0].date).toBe("2026-03-08");
      expect(week.days[0].totalSeconds).toBe(1800 + 3600);
      expect((week.end.getTime() - week.start.getTime()) / 3_600_000).toBe(167);
    });

    it("an entry across the spring-forward gap is 1h of real time, not 2h", () => {
      // 01:30 EST → 03:30 EDT is 1h of elapsed time
      const spanning = entry("2026-03-08T06:30:00Z", "2026-03-08T07:30:00Z");
      const [week] = groupEntriesByWeekAndDay([spanning], opts("America/New_York"));
      expect(week.totalSeconds).toBe(3600);
    });

    it("fall back: the repeated 01:00–02:00 hour is two separate hours of real time", () => {
      const first = entry("2026-11-01T05:30:00Z", "2026-11-01T06:30:00Z"); // 01:30 EDT → 01:30 EST
      const second = entry("2026-11-01T06:30:00Z", "2026-11-01T07:30:00Z"); // 01:30 EST → 02:30 EST
      const [week] = groupEntriesByWeekAndDay([first, second], opts("America/New_York", 0));
      expect(week.days).toHaveLength(1);
      expect(week.days[0].totalSeconds).toBe(7200);
      expect(ids(week.days[0].entries)).toEqual([second.id, first.id]);
      expect((week.end.getTime() - week.start.getTime()) / 3_600_000).toBe(169);
    });

    it("a late-evening entry the night before fall back stays on its own day", () => {
      const night = entry("2026-11-01T03:30:00Z", "2026-11-01T04:30:00Z"); // 23:30 EDT Oct 31
      const [week] = groupEntriesByWeekAndDay([night], opts("America/New_York"));
      expect(week.days[0].date).toBe("2026-10-31");
    });
  });

  describe("leap day", () => {
    it("2028-02-29 (a Tuesday) is its own day in the week of Feb 28", () => {
      const rows = [
        entry("2028-02-28T10:00:00Z", "2028-02-28T11:00:00Z"),
        entry("2028-02-29T10:00:00Z", "2028-02-29T12:00:00Z"),
        entry("2028-03-01T10:00:00Z", "2028-03-01T10:30:00Z"),
      ];
      const [week] = groupEntriesByWeekAndDay(rows, opts("UTC", 1));
      expect(week.weekStartDate).toBe("2028-02-28");
      expect(week.days.map((d) => d.date)).toEqual(["2028-03-01", "2028-02-29", "2028-02-28"]);
      expect(week.totalSeconds).toBe(3600 + 7200 + 1800);
    });

    it("23:30 IST on Feb 29 (18:00Z) is still Feb 29 in Kolkata", () => {
      const [week] = groupEntriesByWeekAndDay([entry("2028-02-29T18:00:00Z", "2028-02-29T19:00:00Z")], opts("Asia/Kolkata"));
      expect(week.days[0].date).toBe("2028-02-29");
    });

    it("a leap-day entry crossing midnight into Mar 1 stays on Feb 29", () => {
      const [week] = groupEntriesByWeekAndDay([entry("2028-02-29T23:30:00Z", "2028-03-01T00:30:00Z")], opts("UTC"));
      expect(week.days[0].date).toBe("2028-02-29");
    });
  });

  it("year boundary: Dec 31 and Jan 1 are in the same Monday week 2026-12-28", () => {
    const rows = [entry("2026-12-31T10:00:00Z", "2026-12-31T11:00:00Z"), entry("2027-01-01T10:00:00Z", "2027-01-01T11:00:00Z")];
    const weeks = groupEntriesByWeekAndDay(rows, opts("UTC", 1));
    expect(weeks).toHaveLength(1);
    expect(weeks[0].weekStartDate).toBe("2026-12-28");
    expect(weeks[0].days.map((d) => d.date)).toEqual(["2027-01-01", "2026-12-31"]);
  });

  describe("running entries", () => {
    it("count up to now and sit in today's group", () => {
      const done = entry("2026-12-05T09:00:00Z", "2026-12-05T10:00:00Z");
      const running = entry("2026-12-05T17:00:00Z", null); // now = 18:00Z
      const [week] = groupEntriesByWeekAndDay([done, running], opts("UTC"));
      expect(week.days[0].totalSeconds).toBe(3600 + 3600);
      expect(ids(week.days[0].entries)).toEqual([running.id, done.id]);
    });

    it("totals move with the injected now", () => {
      const running = entry("2026-12-05T17:00:00Z", null);
      const total = (at: string) =>
        groupEntriesByWeekAndDay([running], { timeZone: "UTC", weekStartsOn: 1, now: new Date(at) })[0].totalSeconds;
      expect(total("2026-12-05T17:00:00Z")).toBe(0);
      expect(total("2026-12-05T17:20:00Z")).toBe(1200);
    });

    it("a timer started before local midnight and still running counts wholly on its start day", () => {
      const running = entry("2026-12-04T23:00:00Z", null); // now 2026-12-05T18:00Z → 19h
      const [week] = groupEntriesByWeekAndDay([running], opts("UTC"));
      expect(week.days).toHaveLength(1);
      expect(week.days[0].date).toBe("2026-12-04");
      expect(week.days[0].totalSeconds).toBe(19 * 3600);
    });
  });

  it("keeps extra fields on entries (generic over T)", () => {
    const e = { ...entry("2026-12-05T10:00:00Z", "2026-12-05T11:00:00Z"), description: "standup", projectId: "p1" };
    const [week] = groupEntriesByWeekAndDay([e], opts("UTC"));
    expect(week.days[0].entries[0]).toBe(e);
    expect(week.days[0].entries[0].description).toBe("standup");
  });

  it("day.start is the first instant of the local day and week.start/end bound the week", () => {
    const [week] = groupEntriesByWeekAndDay([entry("2026-12-05T10:00:00Z", "2026-12-05T11:00:00Z")], opts("America/New_York", 1));
    expect(week.days[0].start.toISOString()).toBe("2026-12-05T05:00:00.000Z");
    expect(week.start.toISOString()).toBe("2026-11-30T05:00:00.000Z");
    expect(week.end.toISOString()).toBe("2026-12-07T05:00:00.000Z");
  });

  it("a day total equals the sum of its rows exactly, however many odd durations", () => {
    const secs = [1, 7, 59, 61, 3599, 1234, 4321, 17, 29, 31];
    const rows = secs.map((s, i) => entry(`2026-12-05T0${i % 10}:00:00Z`, `2026-12-05T0${i % 10}:00:00Z`, s));
    const [week] = groupEntriesByWeekAndDay(rows, opts("UTC"));
    expect(week.days[0].totalSeconds).toBe(secs.reduce((a, b) => a + b, 0));
    expect(week.days[0].totalSeconds).toBe(week.totalSeconds);
  });
});
