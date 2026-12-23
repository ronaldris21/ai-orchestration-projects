import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { badTargets, standIn } from "../../../tests/unit/fixtures/bad-targets";
import { APP_URLS } from "../app-urls";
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

  it("recreates exactly one real service, never its dependencies, even when only its env file changed (CLK-181)", () => {
    expect(appUpArgv(APP["app-prod"])).toEqual(["compose", "-f", COMPOSE_FILE, "--profile", "app", "up", "--detach", "--no-deps", "--force-recreate", "app-prod"]);
    expect(appUpArgv(APP["app-test"])).toEqual(["compose", "-f", COMPOSE_FILE, "--profile", "app", "up", "--detach", "--no-deps", "--force-recreate", "app-test"]);
    expect(appUpArgv(APP["app-prod"]).join(" ")).toContain("--no-deps --force-recreate app-prod");
    expect(appUpArgv(APP["app-prod"]).filter((a) => /^(db-|app-)/.test(a))).toEqual(["app-prod"]);
  });
});

describe("the real targets' URLs (CLK-181)", () => {
  it("app-prod opens under its name and is probed on both loopback families", () => {
    expect(APP["app-prod"].publicUrl).toBe(APP_URLS.production);
    expect(APP["app-prod"].url).toBe("http://127.0.0.1:3200");
    expect(APP["app-prod"].probeUrls).toEqual(["http://127.0.0.1:3200", "http://[::1]:3200"]);
  });

  it("app-test opens at its configured URL and is probed on IPv4 only", () => {
    expect(APP["app-test"].publicUrl).toBe(APP_URLS.testing);
    expect(APP["app-test"].url).toBe("http://127.0.0.1:3100");
    expect(APP["app-test"].probeUrls).toEqual(["http://127.0.0.1:3100"]);
  });
});
