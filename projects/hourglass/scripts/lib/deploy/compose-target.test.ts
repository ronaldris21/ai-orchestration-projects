import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { badTargets, standIn } from "../../../tests/unit/fixtures/bad-targets";
import { APP, COMPOSE_FILE, REAL_COMPOSE, appUpArgv, assertComposeTarget, composeArgs } from "./docker";

const dir = join(tmpdir(), "hgci-compose-target-test");

describe("assertComposeTarget", () => {
  it("accepts the real app-test and app-prod, and a stand-in with its own file and project", () => {
    expect(() => assertComposeTarget(APP["app-test"])).not.toThrow();
    expect(() => assertComposeTarget(APP["app-prod"])).not.toThrow();
    expect(() => assertComposeTarget(standIn(dir))).not.toThrow();
  });

  for (const c of badTargets(dir)) it(`refuses ${c.name}`, () => expect(() => assertComposeTarget(c.target)).toThrow(/refusing compose target/));

  it("ignores a standalone target (assertStandalone owns it)", () => {
    expect(() => assertComposeTarget({ kind: "standalone", name: "app-ci-x", port: 3350, url: "", env: "", databaseUrlInNetwork: "", authSecret: "" })).not.toThrow();
  });

  it("keeps the real compose reference frozen", () => {
    expect(Object.isFrozen(REAL_COMPOSE)).toBe(true);
  });
});

describe("composeArgs and appUpArgv build argv only", () => {
  it("names only the file for the real targets", () => {
    expect(composeArgs(APP["app-prod"])).toEqual(["-f", COMPOSE_FILE]);
    expect(composeArgs(APP["app-test"])).toEqual(["-f", COMPOSE_FILE]);
  });

  it("adds -p for a stand-in", () => {
    expect(composeArgs(standIn(dir))).toEqual(["-f", join(dir, "compose.yml"), "-p", "hgci-0123abcd"]);
  });

  it("recreates exactly one real service, never its dependencies (byte-identical to what ran before the seam)", () => {
    expect(appUpArgv(APP["app-prod"])).toEqual(["compose", "-f", COMPOSE_FILE, "--profile", "app", "up", "--detach", "--no-deps", "app-prod"]);
    expect(appUpArgv(APP["app-test"])).toEqual(["compose", "-f", COMPOSE_FILE, "--profile", "app", "up", "--detach", "--no-deps", "app-test"]);
  });
});
