import { describe, expect, it } from "vitest";
import { createFormatter, DEFAULT_PREFERENCES } from "@/lib/format";
import { addedMessage, entryDate } from "./entry-labels";

const tz = "America/New_York";
const now = new Date("2026-12-05T15:00:00Z");
const fmt = createFormatter({ ...DEFAULT_PREFERENCES, timeZone: tz });

describe("addedMessage", () => {
  const at = (iso: string) => new Date(iso);

  it("says 'today' for an entry on the current local day", () => {
    expect(addedMessage(2700, at("2026-12-05T14:00:00Z"), now, fmt)).toBe("Added 0:45:00 to today.");
  });

  it("says 'yesterday' for the previous local day, judged in the user's zone", () => {
    expect(addedMessage(5400, at("2026-12-04T14:00:00Z"), now, fmt)).toBe("Added 1:30:00 to yesterday.");
    expect(addedMessage(5400, at("2026-12-05T03:00:00Z"), now, fmt)).toBe("Added 1:30:00 to yesterday.");
  });

  it("names the weekday of an entry from the last week", () => {
    expect(addedMessage(3600, at("2026-12-01T14:00:00Z"), now, fmt)).toBe("Added 1:00:00 to Tuesday.");
    expect(addedMessage(3600, at("2026-11-29T14:00:00Z"), now, fmt)).toBe("Added 1:00:00 to Sunday.");
  });

  it("gives the date of an older entry, where a weekday name would be ambiguous", () => {
    expect(addedMessage(3600, at("2026-11-24T14:00:00Z"), now, fmt)).toBe("Added 1:00:00 to Tue, Nov 24.");
    expect(addedMessage(3600, at("2025-12-02T14:00:00Z"), now, fmt)).toBe("Added 1:00:00 to Tue, Dec 2, 2025.");
  });

  it("gives the date of a future entry", () => {
    expect(addedMessage(3600, at("2026-12-08T14:00:00Z"), now, fmt)).toBe("Added 1:00:00 to Tue, Dec 8.");
  });

  it("uses the user's duration and date formats", () => {
    const chosen = createFormatter({ timeZone: tz, weekStart: "monday", dateFormat: "DD/MM/YYYY", timeFormat: "24h", durationFormat: "decimal" });
    expect(addedMessage(5400, at("2026-11-24T14:00:00Z"), now, chosen)).toBe("Added 1.50 to Tue, 24 Nov.");
  });
});

describe("entryDate", () => {
  const day = (iso: string, prefs = fmt) => entryDate(new Date(iso), now, prefs);

  it("names the day in the viewer's zone, with the year only when it isn't the current one", () => {
    expect(day("2026-03-12T12:00:00Z")).toBe("Thu, Mar 12");
    expect(day("2026-01-01T03:00:00Z")).toBe("Wed, Dec 31, 2025");
    expect(day("2027-01-02T12:00:00Z")).toBe("Sat, Jan 2, 2027");
  });

  it("follows the date format", () => {
    expect(day("2026-03-12T12:00:00Z", createFormatter({ ...DEFAULT_PREFERENCES, timeZone: tz, dateFormat: "DD/MM/YYYY" }))).toBe("Thu, 12 Mar");
  });
});
