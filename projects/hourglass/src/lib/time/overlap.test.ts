import { describe, expect, it } from "vitest";
import { manualEntryRange } from "./manual-entry";
import { describeConcerns, spansOverlap, startsInFuture, summarizeOverlap, type Span } from "./overlap";
import { createFormatter, DEFAULT_PREFERENCES } from "@/lib/format";

const NY = "America/New_York";
const at = (iso: string) => new Date(iso);
const span = (a: string, b: string): Span => ({ startedAt: at(a), endedAt: at(b) });

function manual(date: string, start: string, duration: string, timeZone = NY): Span {
  const r = manualEntryRange({ start, end: start, duration }, date, timeZone);
  if (!r.ok) throw new Error(r.error);
  return { startedAt: r.startAt, endedAt: r.endAt };
}

describe("spansOverlap", () => {
  it("is half-open: entries that only touch don't overlap", () => {
    expect(spansOverlap(span("2026-12-01T09:00Z", "2026-12-01T10:00Z"), span("2026-12-01T10:00Z", "2026-12-01T11:00Z"))).toBe(false);
    expect(spansOverlap(span("2026-12-01T10:00Z", "2026-12-01T11:00Z"), span("2026-12-01T09:00Z", "2026-12-01T10:00Z"))).toBe(false);
  });

  it("one second of shared time is an overlap", () => {
    expect(spansOverlap(span("2026-12-01T09:00:00Z", "2026-12-01T10:00:01Z"), span("2026-12-01T10:00:00Z", "2026-12-01T11:00:00Z"))).toBe(true);
  });

  it("a range inside another, and the same range, overlap", () => {
    const outer = span("2026-12-01T06:00Z", "2026-12-01T23:30Z");
    expect(spansOverlap(outer, span("2026-12-01T08:00Z", "2026-12-01T09:00Z"))).toBe(true);
    expect(spansOverlap(outer, outer)).toBe(true);
  });
});

describe("spansOverlap over the zone matrix (America/New_York)", () => {
  const cases: { name: string; a: Span; b: Span; overlaps: boolean }[] = [
    { name: "same day, apart", a: manual("2026-12-09", "09:00", "1h"), b: manual("2026-12-09", "10:00", "1h"), overlaps: false },
    { name: "same day, the complaint's case", a: manual("2026-12-09", "07:58", "9h57m"), b: manual("2026-12-09", "06:00", "17h30m"), overlaps: true },
    { name: "overnight against the next morning", a: manual("2026-12-09", "22:00", "3h"), b: manual("2026-12-10", "00:30", "1h"), overlaps: true },
    { name: "overnight ends where the next day starts", a: manual("2026-12-09", "22:00", "2h"), b: manual("2026-12-10", "00:00", "1h"), overlaps: false },
    { name: "multi-day against a middle day", a: manual("2026-12-08", "09:00", "72h"), b: manual("2026-12-10", "12:00", "1h"), overlaps: true },
    { name: "multi-day against the day after it ends", a: manual("2026-12-08", "09:00", "72h"), b: manual("2026-12-11", "09:00", "1h"), overlaps: false },
    { name: "spring forward: 01:30 for 1h crosses the missing 02:00 hour", a: manual("2026-03-08", "01:30", "1h"), b: manual("2026-03-08", "03:00", "1h"), overlaps: true },
    { name: "spring forward: 01:00-02:00 ends where 03:00 starts", a: manual("2026-03-08", "01:00", "1h"), b: manual("2026-03-08", "03:00", "1h"), overlaps: false },
    { name: "fall back: the repeated 01:30 hour overlaps the first one", a: manual("2026-11-01", "01:30", "1h"), b: manual("2026-11-01", "01:45", "2h"), overlaps: true },
    { name: "fall back: 00:00 for 25h covers the whole day, so 23:30 overlaps", a: manual("2026-11-01", "00:00", "25h"), b: manual("2026-11-01", "23:30", "30m"), overlaps: true },
    { name: "fall back: 00:00 for 24h stops an hour before the next local midnight", a: manual("2026-11-01", "00:00", "24h"), b: manual("2026-11-02", "00:00", "1h"), overlaps: false },
    { name: "fall back: 25h ends exactly at the next local midnight", a: manual("2026-11-01", "00:00", "25h"), b: manual("2026-11-02", "00:00", "1h"), overlaps: false },
  ];
  it.each(cases)("$name", ({ a, b, overlaps }) => {
    expect(spansOverlap(a, b)).toBe(overlaps);
    expect(spansOverlap(b, a)).toBe(overlaps);
  });
});

describe("spansOverlap agrees with a second-by-second sweep", () => {
  it("for 400 seeded random pairs", () => {
    let seed = 20261209;
    const rand = (n: number) => {
      seed = (seed * 1_664_525 + 1_013_904_223) % 4_294_967_296;
      return seed % n;
    };
    const base = at("2026-03-07T12:00:00Z").getTime();
    const mk = (): Span => {
      const s = base + rand(60) * 600_000;
      return { startedAt: new Date(s), endedAt: new Date(s + (1 + rand(12)) * 600_000) };
    };
    for (let i = 0; i < 400; i++) {
      const a = mk();
      const b = mk();
      let shared = false;
      for (let t = base; t < base + 120 * 600_000 && !shared; t += 600_000) {
        shared = t >= a.startedAt.getTime() && t < a.endedAt.getTime() && t >= b.startedAt.getTime() && t < b.endedAt.getTime();
      }
      expect(spansOverlap(a, b), `${JSON.stringify(a)} ${JSON.stringify(b)}`).toBe(shared);
      expect(spansOverlap(b, a)).toBe(shared);
    }
  });
});

describe("summarizeOverlap", () => {
  const range = span("2026-12-09T11:00Z", "2026-12-09T20:00Z");
  const entry = (from: string, to: string, description = "") => ({ ...span(from, to), description });

  it("is null when nothing overlaps", () => {
    expect(summarizeOverlap(range, [])).toBeNull();
    expect(summarizeOverlap(range, [entry("2026-12-09T08:00Z", "2026-12-09T11:00Z"), entry("2026-12-09T20:00Z", "2026-12-09T21:00Z")])).toBeNull();
  });

  it("counts the overlapping entries and names them by start, leaving out the ones that miss", () => {
    const others = [entry("2026-12-09T12:58Z", "2026-12-09T14:00Z", "b"), entry("2026-12-09T08:00Z", "2026-12-09T11:30Z", "a"), entry("2026-12-09T15:00Z", "2026-12-09T22:55Z", "c"), entry("2026-12-08T09:00Z", "2026-12-08T10:00Z", "x")];
    expect(summarizeOverlap(range, others)).toEqual({ count: 3, entries: [others[1], others[0], others[2]] });
  });

  it("counts every overlap but names only the first three", () => {
    const others = ["16", "12", "15", "13", "14"].map((h) => entry(`2026-12-09T${h}:00Z`, `2026-12-09T${h}:30Z`, h));
    const found = summarizeOverlap(range, others);
    expect(found?.count).toBe(5);
    expect(found?.entries.map((e) => e.description)).toEqual(["12", "13", "14"]);
  });
});

describe("startsInFuture", () => {
  const now = at("2026-12-09T15:00:00Z");
  it("is true only for a start after now", () => {
    expect(startsInFuture(at("2026-12-09T15:00:01Z"), now)).toBe(true);
    expect(startsInFuture(at("2026-12-09T15:00:00Z"), now)).toBe(false);
    expect(startsInFuture(at("2026-12-09T14:00:00Z"), now)).toBe(false);
  });
});

describe("describeConcerns", () => {
  const wording = createFormatter({ ...DEFAULT_PREFERENCES, timeZone: NY }).span;
  const entry = (from: string, to: string, description: string) => ({ ...span(from, to), description });

  it("names each overlapping entry with a 12-hour clock in the user's zone", () => {
    const overlap = { count: 2, entries: [entry("2026-12-09T12:58Z", "2026-12-09T14:00Z", "Standup"), entry("2026-12-09T15:00Z", "2026-12-09T22:55Z", "")] };
    expect(describeConcerns({ future: false, overlap }, wording)).toEqual({
      notes: ["Overlaps 2 entries"],
      entries: [
        { description: "Standup", range: "7:58 AM – 9:00 AM" },
        { description: "", range: "10:00 AM – 5:55 PM" },
      ],
      more: null,
    });
  });

  it("says entry for one, and adds the dates when that entry crosses a local day", () => {
    const overlap = { count: 1, entries: [entry("2026-12-10T03:00Z", "2026-12-10T07:00Z", "Night shift")] };
    expect(describeConcerns({ future: false, overlap }, wording)).toEqual({
      notes: ["Overlaps 1 entry"],
      entries: [{ description: "Night shift", range: "Dec 9, 10:00 PM – Dec 10, 2:00 AM" }],
      more: null,
    });
  });

  it("words a running entry as its start to now, never by the instant the check ran (CLK-296)", () => {
    const running = (from: string, to: string) => ({ ...entry(from, to, "x"), running: true });
    // Started seconds ago, and started the evening before.
    const overlap = { count: 2, entries: [running("2026-12-09T12:58:00Z", "2026-12-09T12:58:20Z"), running("2026-12-09T03:00:00Z", "2026-12-09T12:58:20Z")] };
    const ranges = (timeFormat: "12h" | "24h") =>
      describeConcerns({ future: false, overlap }, createFormatter({ ...DEFAULT_PREFERENCES, timeZone: NY, timeFormat }).span).entries.map((e) => e.range);

    expect(ranges("12h")).toEqual(["7:58 AM – now", "Dec 8, 10:00 PM – now"]);
    expect(ranges("24h")).toEqual(["07:58 – now", "Dec 8, 22:00 – now"]);
  });

  it("says how many more entries overlap than are named", () => {
    const overlap = { count: 5, entries: [entry("2026-12-09T13:00Z", "2026-12-09T14:00Z", "a"), entry("2026-12-09T14:00Z", "2026-12-09T15:00Z", "b"), entry("2026-12-09T15:00Z", "2026-12-09T16:00Z", "c")] };
    expect(describeConcerns({ future: false, overlap }, wording).more).toBe("and 2 more");
  });

  it("puts the future note first and keeps it alone when nothing overlaps", () => {
    expect(describeConcerns({ future: true, overlap: null }, wording)).toEqual({ notes: ["This entry is in the future"], entries: [], more: null });
    const overlap = { count: 1, entries: [entry("2026-12-09T13:00Z", "2026-12-09T15:00Z", "x")] };
    expect(describeConcerns({ future: true, overlap }, wording).notes).toEqual(["This entry is in the future", "Overlaps 1 entry"]);
  });

  it("is empty when there is nothing to ask", () => {
    expect(describeConcerns({ future: false, overlap: null }, wording)).toEqual({ notes: [], entries: [], more: null });
  });
});
