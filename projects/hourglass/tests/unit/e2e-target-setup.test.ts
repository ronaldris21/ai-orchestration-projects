// Layer 2 of the target guard: the e2e globalSetup, which needs no env file (it runs from a `git archive` export). Every
// URL here goes to a parser only; nothing connects.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NOT_IN_RELEASE_GATE } from "../e2e/release-gate";
import { assertConnectedDb, e2eTargetProblem } from "../e2e/fixtures/e2e-target-setup";
import { ACCEPTED_BY_BOTH, ACCEPTED_BY_TESTING_ONLY, REFUSED_URLS } from "./helpers/db-target-urls";

const GOOD = { E2E_DATABASE_URL: ACCEPTED_BY_BOTH[0], E2E_BASE_URL: "http://127.0.0.1:3333" };

describe("e2eTargetProblem", () => {
  it("accepts a ci_* database on the testing port with a 33xx loopback base URL", () => {
    expect(e2eTargetProblem(GOOD)).toBeNull();
    expect(e2eTargetProblem({ ...GOOD, E2E_BASE_URL: "http://localhost:3399" })).toBeNull();
  });

  it.each(REFUSED_URLS.map((r) => [r.label, r] as const))("refuses a database URL that is %s", (_l, r) => {
    expect(e2eTargetProblem({ ...GOOD, E2E_DATABASE_URL: r.url, ...r.env })).not.toBeNull();
  });

  it.each(ACCEPTED_BY_TESTING_ONLY)("refuses %s: the e2e gate never runs on the testing database itself", (url) => {
    expect(e2eTargetProblem({ ...GOOD, E2E_DATABASE_URL: url })).toMatch(/database/);
  });

  it.each([
    ["no database URL", { E2E_BASE_URL: GOOD.E2E_BASE_URL }, /E2E_DATABASE_URL/],
    ["no base URL", { E2E_DATABASE_URL: GOOD.E2E_DATABASE_URL }, /E2E_BASE_URL/],
    ["app-test's port", { ...GOOD, E2E_BASE_URL: "http://127.0.0.1:3100" }, /33/],
    ["app-prod's port", { ...GOOD, E2E_BASE_URL: "http://127.0.0.1:3200" }, /33/],
    ["a non-loopback host", { ...GOOD, E2E_BASE_URL: "http://example.com:3333" }, /loopback|machine/],
    ["https", { ...GOOD, E2E_BASE_URL: "https://127.0.0.1:3333" }, /http/],
    ["an unparsable base URL", { ...GOOD, E2E_BASE_URL: "nope" }, /E2E_BASE_URL/],
  ])("refuses %s", (_l, env, why) => {
    expect(e2eTargetProblem(env)).toMatch(why);
  });

  it.each([["DOCKER_HOST", "x"], ["HOURGLASS_X", "1"], ["PGPORT", "5"], ["GH_TOKEN", "t"], ["DATABASE_URL", "u"]])("under E2E_TARGET=release refuses %s in the environment", (name, value) => {
    expect(e2eTargetProblem({ ...GOOD, E2E_TARGET: "release", [name]: value })).toMatch(new RegExp(name));
  });

  it("outside the release gate CI's full environment is allowed (HOURGLASS_* and DOCKER_HOST are common there)", () => {
    expect(e2eTargetProblem({ ...GOOD, DOCKER_HOST: "x", HOURGLASS_X: "1" })).toBeNull();
  });
});

describe("assertConnectedDb: the server's own answer", () => {
  const sql = (name: string) => (async () => [{ name }]) as never;
  it("passes for the expected ci_* name and throws for hourglass_test or another ci_* name", async () => {
    await expect(assertConnectedDb(sql("ci_1733500000000_abc123"), "ci_1733500000000_abc123")).resolves.toBeUndefined();
    await expect(assertConnectedDb(sql("hourglass_test"), "ci_1733500000000_abc123")).rejects.toThrow(/refusing/);
    await expect(assertConnectedDb(sql("ci_1733500000000_def456"), "ci_1733500000000_abc123")).rejects.toThrow(/refusing/);
    await expect(assertConnectedDb(sql("hourglass_test"), "hourglass_test")).rejects.toThrow(/refusing/);
  });
});

describe("the specs left out of the release gate", () => {
  it.each(Object.keys(NOT_IN_RELEASE_GATE))("%s is an existing spec with a reason", (file) => {
    expect(existsSync(join(import.meta.dirname, "../e2e", file))).toBe(true);
    expect(NOT_IN_RELEASE_GATE[file]?.length).toBeGreaterThan(10);
  });

  // The release export has no .env files and no .next/standalone (release S5-R1 stopped on this, CLK-207).
  it("lists every spec that starts its own server or database", () => {
    const dir = join(import.meta.dirname, "../e2e");
    const own = readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".spec.ts") && !f.startsWith("visual"))
      .filter((f) => /\b(startStandalone|createMigratedThrowawayDb|createThrowawayDb)\(/.test(readFileSync(join(dir, f), "utf8")));
    expect(own).toContain("system-pages-errors.spec.ts");
    expect(own.filter((f) => !(f in NOT_IN_RELEASE_GATE))).toEqual([]);
  });
});

describe("playwright.config.ts testIgnore", () => {
  afterEach(() => vi.unstubAllEnvs());

  async function ignored(target: string) {
    vi.resetModules();
    vi.stubEnv("E2E_BASE_URL", GOOD.E2E_BASE_URL);
    vi.stubEnv("E2E_TARGET", target);
    return (await import("../../playwright.config")).default.testIgnore;
  }

  it("leaves system-pages-errors.spec.ts out of the release gate only; CI runs it", async () => {
    expect(await ignored("release")).toContain("**/system-pages-errors.spec.ts");
    expect(await ignored("")).not.toContain("**/system-pages-errors.spec.ts");
    expect(await ignored("release")).not.toContain("**/system-pages.spec.ts");
  });
});
