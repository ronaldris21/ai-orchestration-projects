import { describe, expect, it } from "vitest";
import { between, weekOf } from "./report-range";

describe("between", () => {
  it("orders the two days however they were picked", () => {
    expect(between("2026-03-09", "2026-03-12")).toEqual({ from: "2026-03-09", to: "2026-03-12" });
    expect(between("2026-03-12", "2026-03-09")).toEqual({ from: "2026-03-09", to: "2026-03-12" });
    expect(between("2026-03-09", "2026-03-09")).toEqual({ from: "2026-03-09", to: "2026-03-09" });
  });
});

describe("weekOf", () => {
  it("is the seven days from the week's start", () => {
    expect(weekOf("2026-03-11", 1)).toEqual({ from: "2026-03-09", to: "2026-03-15" });
    expect(weekOf("2026-03-11", 0)).toEqual({ from: "2026-03-08", to: "2026-03-14" });
    expect(weekOf("2027-01-01", 1)).toEqual({ from: "2026-12-28", to: "2027-01-03" });
  });
});
