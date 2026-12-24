import { describe, expect, it } from "vitest";
import { billableWithProject } from "./billable";

describe("billableWithProject (CLK-159)", () => {
  it.each([
    ["a billable default turns $ on for an entry that had no project", false, { billableByDefault: true }, true],
    ["a project with no billable default leaves $ off", false, { billableByDefault: false }, false],
    ["a project with no billable default never turns $ off", true, { billableByDefault: false }, true],
    ["a cleared or changed project keeps $ on", true, null, true],
    ["a cleared or changed project keeps $ off", false, null, false],
  ] as const)("%s", (_name, current, first, expected) => {
    expect(billableWithProject(current, first)).toBe(expected);
  });
});
