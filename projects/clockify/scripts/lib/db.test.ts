import { describe, expect, it } from "vitest";
import { orphanedNames } from "./db";

describe("orphanedNames", () => {
  const now = Date.parse("2026-12-05T22:00:00Z");
  const hours = (h: number) => now - h * 3600_000;
  const TWO_HOURS = 2 * 3600_000;

  it("picks ci_ and preview_ databases older than the cutoff", () => {
    const names = [`ci_${hours(3)}_abc123`, `preview_${hours(5)}_0f0f0f`, `ci_${hours(1)}_aaaaaa`];
    expect(orphanedNames(names, now, TWO_HOURS)).toEqual([`ci_${hours(3)}_abc123`, `preview_${hours(5)}_0f0f0f`]);
  });

  it("never touches databases that are not throwaway ones", () => {
    const names = ["hourglass_test", "postgres", "template1", `ci_${hours(3)}`, `prod_${hours(9)}_abc123`, `ci_${hours(3)}_ABC123`];
    expect(orphanedNames(names, now, TWO_HOURS)).toEqual([]);
  });
});
