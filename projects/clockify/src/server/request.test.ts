import { describe, expect, it } from "vitest";
import { isTimeZone, safeNext } from "./request";

describe("safeNext", () => {
  it("keeps same-site paths and rejects other origins", () => {
    expect(safeNext("/team")).toBe("/team");
    expect(safeNext("/invite/abc")).toBe("/invite/abc");
    expect(safeNext("//evil.example")).toBe("/tracker");
    expect(safeNext("/\\evil.example")).toBe("/tracker");
    expect(safeNext("https://evil.example")).toBe("/tracker");
    expect(safeNext(null)).toBe("/tracker");
  });
});

describe("isTimeZone", () => {
  it("accepts IANA zones only", () => {
    expect(isTimeZone("UTC")).toBe(true);
    expect(isTimeZone("America/Chicago")).toBe(true);
    expect(isTimeZone("Mars/Olympus")).toBe(false);
    expect(isTimeZone("")).toBe(false);
  });
});
