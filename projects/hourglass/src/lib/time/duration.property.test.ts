// CLK-41: the duration maths over generated inputs. A failure prints a seed and a path: pass both to fc.assert to replay it.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { formatDuration, MAX_DURATION_SECONDS, parseDuration, sumDurations, type DurationFormat } from "./duration";

const RUNS = { numRuns: 5_000 };
const seconds = fc.integer({ min: 0, max: MAX_DURATION_SECONDS });
/** The smallest step each format can say, in seconds: a minute, or a hundredth of an hour. */
const STEP: Record<DurationFormat, number> = { full: 1, compact: 60, decimal: 36 };
const FORMATS = Object.keys(STEP) as DurationFormat[];

const readBack = (s: number, format: DurationFormat): number => {
  const parsed = parseDuration(formatDuration(s, format));
  if (!parsed.ok) throw new Error(`${formatDuration(s, format)} is not read back: ${parsed.message}`);
  return parsed.seconds;
};

describe("duration properties", () => {
  it.each(FORMATS)("parseDuration reads back the seconds formatDuration(%s) wrote", (format) => {
    const step = STEP[format];
    fc.assert(fc.property(fc.integer({ min: 0, max: MAX_DURATION_SECONDS / step }), (steps) => {
      expect(readBack(steps * step, format)).toBe(steps * step);
    }), RUNS);
  });

  it.each(FORMATS)("formatDuration(%s) of any seconds reads back within half its step", (format) => {
    fc.assert(fc.property(seconds, (s) => {
      expect(Math.abs(readBack(s, format) - s)).toBeLessThanOrEqual(STEP[format] / 2);
    }), RUNS);
  });

  it("sumDurations of the parts equals the whole", () => {
    const parts = fc.array(fc.array(seconds, { maxLength: 20 }), { maxLength: 10 });
    fc.assert(fc.property(parts, (groups) => {
      const total = groups.flat().reduce((a, b) => a + b, 0);
      expect(sumDurations(groups.map((group) => sumDurations(group)))).toBe(total);
      expect(sumDurations(groups.flat())).toBe(total);
    }), RUNS);
  });
});
