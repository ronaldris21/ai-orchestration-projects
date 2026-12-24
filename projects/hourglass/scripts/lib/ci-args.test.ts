import { describe, expect, it } from "vitest";
import { parseCiArgs } from "./ci-args";

describe("parseCiArgs", () => {
  it("decides by the diff without flags, and can only force a run", () => {
    expect(parseCiArgs([])).toEqual({ deployTests: "auto" });
    expect(parseCiArgs(["--deploy-tests", "always"])).toEqual({ deployTests: "always" });
  });

  it.each([
    [["--deploy-tests", "never"]],
    [["--deploy-tests", "skip"]],
    [["--deploy-tests"]],
    [["--skip-deploy-tests"]],
    [["--deploy-tests", "always", "extra"]],
  ])("refuses %j", (argv) => {
    expect(() => parseCiArgs(argv)).toThrow(/usage/);
  });
});
