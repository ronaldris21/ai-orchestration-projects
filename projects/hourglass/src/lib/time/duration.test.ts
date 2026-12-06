import { describe, expect, it } from "vitest";
import { formatDuration, MAX_DURATION_SECONDS, parseDuration, sumDurations } from "./duration";

const H = 3600;

describe("parseDuration: accepted forms", () => {
  const cases: [string, number][] = [
    // clock
    ["1:30", 1 * H + 30 * 60],
    ["0:45", 45 * 60],
    ["1:30:15", 1 * H + 30 * 60 + 15],
    ["12:05:09", 12 * H + 5 * 60 + 9],
    ["00:00:00", 0],
    ["100:00", 100 * H],
    ["1:5", H + 5 * 60],
    // units
    ["1h30m", 1 * H + 30 * 60],
    ["1h 30m", 1 * H + 30 * 60],
    ["1H 30M", 1 * H + 30 * 60],
    ["1h30m15s", 1 * H + 30 * 60 + 15],
    ["2h", 2 * H],
    ["90m", 90 * 60],
    ["45s", 45],
    ["2 hours 5 minutes", 2 * H + 5 * 60],
    ["1hr 10min 5sec", H + 10 * 60 + 5],
    ["1.5h", 5400],
    ["1,5h", 5400],
    ["0.5m", 30],
    ["999h", 999 * H],
    // decimal hours
    ["1.5", 5400],
    ["1,5", 5400],
    [".5", 1800],
    [",25", 900],
    ["0.25", 900],
    ["2.75", 2.75 * H],
    ["0.01", 36],
    // bare integers (Clockify-style)
    ["0", 0],
    ["2", 2 * H],
    ["8", 8 * H],
    ["12", 12 * H],
    ["99", 99 * H],
    ["130", 1 * H + 30 * 60],
    ["100", 1 * H],
    ["959", 9 * H + 59 * 60],
    ["1230", 12 * H + 30 * 60],
    ["0030", 30 * 60],
    // whitespace
    ["  1:30  ", 5400],
    ["\t90m\n", 5400],
  ];
  it.each(cases)("%j → %d s", (input, seconds) => {
    expect(parseDuration(input)).toEqual({ ok: true, seconds });
  });
});

describe("parseDuration: rejected input", () => {
  const cases: [string, string][] = [
    ["", "empty"],
    ["   ", "empty"],
    ["-1", "negative"],
    ["-1:30", "negative"],
    ["-90m", "negative"],
    ["-0.5", "negative"],
    ["999:00:01", "too_large"],
    ["1000:00", "too_large"],
    ["1000h", "too_large"],
    ["999.01", "too_large"],
    ["60000m", "too_large"],
    ["abc", "invalid"],
    ["h", "invalid"],
    ["1h30", "invalid"],
    ["30m 1h", "invalid"],
    ["1:60", "invalid"],
    ["1:30:60", "invalid"],
    ["1:2:3:4", "invalid"],
    [":30", "invalid"],
    ["1:", "invalid"],
    ["190", "invalid"], // 1:90
    ["12345", "invalid"], // five digits are ambiguous
    ["1.", "invalid"],
    ["1.2.3", "invalid"],
    ["1,5,5", "invalid"],
    ["1e3", "invalid"],
    ["1 30", "invalid"],
    ["1h m", "invalid"],
  ];
  it.each(cases)("%j → %s", (input, error) => {
    const result = parseDuration(input);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBe(error);
      expect(result.message.length).toBeGreaterThan(0);
    }
  });

  it("allows exactly 999h but not one second more", () => {
    expect(parseDuration("999:00:00")).toEqual({ ok: true, seconds: MAX_DURATION_SECONDS });
    expect(parseDuration("999:00:01").ok).toBe(false);
  });
});

describe("formatDuration", () => {
  const cases: [number, string, string, string][] = [
    // seconds, full, compact, decimal
    [0, "0:00:00", "0:00", "0.00"],
    [1, "0:00:01", "0:00", "0.00"],
    [29, "0:00:29", "0:00", "0.01"],
    [30, "0:00:30", "0:01", "0.01"], // compact rounds half up
    [59, "0:00:59", "0:01", "0.02"],
    [60, "0:01:00", "0:01", "0.02"],
    [3599, "0:59:59", "1:00", "1.00"], // rounding carries into hours
    [3600, "1:00:00", "1:00", "1.00"],
    [5400, "1:30:00", "1:30", "1.50"],
    [5405, "1:30:05", "1:30", "1.50"],
    [5429, "1:30:29", "1:30", "1.51"],
    [5430, "1:30:30", "1:31", "1.51"],
    [86399, "23:59:59", "24:00", "24.00"],
    [86400, "24:00:00", "24:00", "24.00"], // hours do not wrap at 24
    [90061, "25:01:01", "25:01", "25.02"],
    [MAX_DURATION_SECONDS, "999:00:00", "999:00", "999.00"],
    [1200, "0:20:00", "0:20", "0.33"],
  ];
  it.each(cases)("%d s", (seconds, full, compact, decimal) => {
    expect(formatDuration(seconds, "full")).toBe(full);
    expect(formatDuration(seconds, "compact")).toBe(compact);
    expect(formatDuration(seconds, "decimal")).toBe(decimal);
  });

  it("defaults to full", () => {
    expect(formatDuration(5405)).toBe("1:30:05");
  });

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])("throws for %d", (bad) => {
    expect(() => formatDuration(bad)).toThrow(RangeError);
  });

  it("round-trips full output through parseDuration", () => {
    for (const s of [0, 1, 59, 60, 3599, 3600, 5405, 86399, 90061, MAX_DURATION_SECONDS]) {
      expect(parseDuration(formatDuration(s, "full"))).toEqual({ ok: true, seconds: s });
    }
  });
});

describe("sumDurations", () => {
  it("sums to the second: 3 × 20m = 1:00:00", () => {
    const total = sumDurations([1200, 1200, 1200]);
    expect(total).toBe(3600);
    expect(formatDuration(total, "full")).toBe("1:00:00");
  });

  it("is exact where summing formatted values would drift", () => {
    // Each row rounds to 0:01 in compact, three rows would read 0:03, but the real total is 1:30.
    const rows = [30, 30, 30];
    expect(rows.map((r) => formatDuration(r, "compact"))).toEqual(["0:01", "0:01", "0:01"]);
    expect(sumDurations(rows)).toBe(90);
    expect(formatDuration(sumDurations(rows), "full")).toBe("0:01:30");
  });

  it("returns 0 for no rows", () => {
    expect(sumDurations([])).toBe(0);
  });

  it.each([[[1.5]], [[Number.NaN]], [[Number.POSITIVE_INFINITY]]])("rejects non-integers %j", (v) => {
    expect(() => sumDurations(v)).toThrow(RangeError);
  });
});
