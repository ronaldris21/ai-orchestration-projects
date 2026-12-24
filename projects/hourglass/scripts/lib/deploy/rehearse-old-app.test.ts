import { describe, expect, it } from "vitest";
import { rehearseOldApp } from "./pipeline";

const rehearse = (firstDeploy: boolean) => rehearseOldApp("", firstDeploy, "", "", "", () => {});

describe("rehearseOldApp with no old app (CLK-297)", () => {
  it("skips only a declared first deploy, and says so", async () => {
    expect(await rehearse(true)).toMatch(/declared first deploy/);
  });

  it("throws when nobody declared one: the second lock behind preflight", async () => {
    await expect(rehearse(false)).rejects.toThrow(/no old app to rehearse/);
  });
});
