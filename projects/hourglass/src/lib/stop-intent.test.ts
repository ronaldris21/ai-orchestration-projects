import { describe, expect, it } from "vitest";
import { readStopIntent } from "./stop-intent";

describe("readStopIntent", () => {
  it("reads the timer and the press", () => {
    expect(readStopIntent("0b9d0a52-6f0e-4d8e-9b57-1f7f1f0a2c11.1798112710386")).toEqual({ id: "0b9d0a52-6f0e-4d8e-9b57-1f7f1f0a2c11", clickedAt: 1798112710386 });
  });

  it.each([undefined, "", "abc", "abc.", "abc.soon", ".1798112710386", "abc.-5"])("has nothing for %j", (value) => {
    expect(readStopIntent(value)).toBeUndefined();
  });
});
