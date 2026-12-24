import { describe, expect, it } from "vitest";
import { addedMessage, dateRangeLabel, entryDate, timeRange, weekLabel } from "./entry-labels";

const tz = "America/New_York";
const now = new Date("2026-12-05T15:00:00Z");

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

describe("addedMessage", () => {
  const at = (iso: string) => new Date(iso);

  it("says 'today' for an entry on the current local day", () => {
    expect(addedMessage(2700, at("2026-12-05T14:00:00Z"), now, tz)).toBe("Added 0:45:00 to today.");
  });

  it("says 'yesterday' for the previous local day, judged in the user's zone", () => {
    expect(addedMessage(5400, at("2026-12-04T14:00:00Z"), now, tz)).toBe("Added 1:30:00 to yesterday.");
    expect(addedMessage(5400, at("2026-12-05T03:00:00Z"), now, tz)).toBe("Added 1:30:00 to yesterday.");
  });

  it("names the weekday of an entry from the last week", () => {
    expect(addedMessage(3600, at("2026-12-01T14:00:00Z"), now, tz)).toBe("Added 1:00:00 to Tuesday.");
    expect(addedMessage(3600, at("2026-11-29T14:00:00Z"), now, tz)).toBe("Added 1:00:00 to Sunday.");
  });

  it("gives the date of an older entry, where a weekday name would be ambiguous", () => {
    expect(addedMessage(3600, at("2026-11-24T14:00:00Z"), now, tz)).toBe("Added 1:00:00 to Tue, Nov 24.");
    expect(addedMessage(3600, at("2025-12-02T14:00:00Z"), now, tz)).toBe("Added 1:00:00 to Tue, Dec 2, 2025.");
  });

  it("gives the date of a future entry", () => {
    expect(addedMessage(3600, at("2026-12-08T14:00:00Z"), now, tz)).toBe("Added 1:00:00 to Tue, Dec 8.");
  });
});

describe("entryDate", () => {
  it("names the day in the viewer's zone, with the year only when it isn't the current one", () => {
    expect(entryDate(new Date("2026-03-12T12:00:00Z"), now, tz)).toBe("Thu, Mar 12");
    expect(entryDate(new Date("2026-01-01T03:00:00Z"), now, tz)).toBe("Wed, Dec 31, 2025");
    expect(entryDate(new Date("2027-01-02T12:00:00Z"), now, tz)).toBe("Sat, Jan 2, 2027");
  });
});
