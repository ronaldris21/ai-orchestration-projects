import { describe, expect, it } from "vitest";
import { manualEntryRange } from "./manual-entry";
import { describeConcerns, spansOverlap, startsInFuture, summarizeOverlap, type Span } from "./overlap";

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

  it("is null when nothing overlaps", () => {
    expect(summarizeOverlap(range, [])).toBeNull();
    expect(summarizeOverlap(range, [span("2026-12-09T08:00Z", "2026-12-09T11:00Z"), span("2026-12-09T20:00Z", "2026-12-09T21:00Z")])).toBeNull();
  });

  it("counts the overlapping entries and spans from the earliest start to the latest end", () => {
    const others = [span("2026-12-09T12:58Z", "2026-12-09T14:00Z"), span("2026-12-09T08:00Z", "2026-12-09T11:30Z"), span("2026-12-09T15:00Z", "2026-12-09T22:55Z"), span("2026-12-08T09:00Z", "2026-12-08T10:00Z")];
    expect(summarizeOverlap(range, others)).toEqual({ count: 3, from: at("2026-12-09T08:00Z"), to: at("2026-12-09T22:55Z") });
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
  it("names the overlap with a 12-hour clock in the user's zone", () => {
    const overlap = { count: 3, from: manual("2026-12-09", "07:58", "1h").startedAt, to: manual("2026-12-09", "17:00", "55m").endedAt };
    expect(describeConcerns({ future: false, overlap }, NY)).toEqual(["Overlaps 3 entries, 7:58 AM – 5:55 PM"]);
  });

  it("says entry for one, and adds the dates when the span crosses a local day", () => {
    const overlap = { count: 1, from: manual("2026-12-09", "22:00", "1h").startedAt, to: manual("2026-12-10", "01:00", "1h").endedAt };
    expect(describeConcerns({ future: false, overlap }, NY)).toEqual(["Overlaps 1 entry, Dec 9, 10:00 PM – Dec 10, 2:00 AM"]);
  });

  it("puts the future line first and keeps it alone when nothing overlaps", () => {
    expect(describeConcerns({ future: true, overlap: null }, NY)).toEqual(["This entry is in the future"]);
    const overlap = { count: 2, from: at("2026-12-09T13:00Z"), to: at("2026-12-09T15:00Z") };
    expect(describeConcerns({ future: true, overlap }, NY)).toEqual(["This entry is in the future", "Overlaps 2 entries, 8:00 AM – 10:00 AM"]);
  });

  it("is empty when there is nothing to ask", () => {
    expect(describeConcerns({ future: false, overlap: null }, NY)).toEqual([]);
  });
});
