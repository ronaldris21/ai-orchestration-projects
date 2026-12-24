// CLK-361: preflight's "no container" hint names the last served version, but never one a rollback would refuse.
import { describe, expect, it, vi } from "vitest";
import { standIn } from "../../../tests/unit/fixtures/bad-targets";
import { type OldAppDeps, proveOldApp } from "./old-app";

vi.mock("./docker", async (original) => ({ ...(await original<typeof import("./docker")>()), runningImage: async () => null }));

const LAST = "0123456789abcdef0123456789abcdef01234567";
const prod = { app: standIn("/nowhere"), label: "a stand-in", db: { url: "", container: "db-test" as const, dbName: "" }, firstDeploy: false, lastServed: LAST };

const refusal = (fits?: OldAppDeps["fits"]) =>
  proveOldApp(prod, { commitKnown: () => true, facts: async () => ({ tables: 3, recorded: 5 }), fits }).then(
    () => "",
    (err: Error) => err.message,
  );

describe("proveOldApp with no container", () => {
  it("names the rollback to the last served version when it fits the database", async () => {
    const asked: [string, number][] = [];
    await expect(refusal((sha, recorded) => (asked.push([sha, recorded]), true))).resolves.toContain("--to 0123456789ab");
    expect(asked).toEqual([[LAST, 5]]);
  });

  it("names no version when the last served one would be refused", async () => {
    const text = await refusal(() => false);
    expect(text).toContain("it last served hourglass:0123456789ab");
    expect(text).toMatch(/: tell the owner, change nothing$/);
    expect(text).not.toContain("--to");
  });
});
