import { describe, expect, it } from "vitest";
import { dateRangeLabel, timeRange, weekLabel } from "./entry-labels";

const tz = "America/New_York";
const now = new Date("2026-12-05T15:00:00Z"); // Sat, Dec 5 2026, 10:00 AM in New York

describe("weekLabel", () => {
  it("names the current and the previous week, and dates older ones", () => {
    expect(weekLabel("2026-11-30", now, tz, 1)).toBe("This week");
    expect(weekLabel("2026-11-23", now, tz, 1)).toBe("Last week");
    expect(weekLabel("2026-11-16", now, tz, 1)).toBe("Nov 16 – Nov 22");
  });

  it("follows the week start", () => {
    expect(weekLabel("2026-11-29", now, tz, 0)).toBe("This week");
    expect(weekLabel("2026-11-30", now, tz, 0)).toBe("Nov 30 – Dec 6");
  });

  it("adds the year to a week of another year", () => {
    expect(weekLabel("2025-12-29", now, tz, 1)).toBe("Dec 29 – Jan 4");
    expect(weekLabel("2025-12-22", now, tz, 1)).toBe("Dec 22 – Dec 28, 2025");
  });
});

describe("dateRangeLabel", () => {
  it("formats both civil dates, whatever the zone's offset", () => {
    expect(dateRangeLabel("2026-11-09", "2026-11-22", now, "Pacific/Kiritimati")).toBe("Nov 9 – Nov 22");
    expect(dateRangeLabel("2026-11-09", "2026-11-22", now, "Pacific/Pago_Pago")).toBe("Nov 9 – Nov 22");
  });
});

describe("timeRange", () => {
  it("shows local 12-hour start and end times", () => {
    expect(timeRange(new Date("2026-12-05T14:00:00Z"), new Date("2026-12-05T15:30:00Z"), tz)).toEqual({ text: "9:00 AM – 10:30 AM", extraDays: 0 });
  });

  it("counts the local days an entry runs past midnight", () => {
    expect(timeRange(new Date("2026-12-05T03:00:00Z"), new Date("2026-12-05T06:00:00Z"), tz)).toEqual({ text: "10:00 PM – 1:00 AM", extraDays: 1 });
    expect(timeRange(new Date("2026-12-05T03:00:00Z"), new Date("2026-12-05T06:00:00Z"), "UTC").extraDays).toBe(0);
    expect(timeRange(new Date("2026-12-01T12:00:00Z"), new Date("2026-12-03T12:00:00Z"), tz).extraDays).toBe(2);
  });
});
