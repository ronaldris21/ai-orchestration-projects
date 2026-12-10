import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { dbTargetProblem } from "../../src/db/target-guard";
import { ACCEPTED_BY_BOTH, ACCEPTED_BY_TESTING_ONLY, REFUSED_URLS } from "../../tests/unit/helpers/db-target-urls";
import { CI_DB, CI_DB_NAME, TESTING_DB_NAME, TESTING_DB_PORT, TESTING_SERVER_DB } from "./db-targets";
import { THROWAWAY_NAME } from "./db";
import { THROWAWAY_DB_NAME } from "../../src/db/target-guard";

describe.each([
  ["TESTING_SERVER_DB", TESTING_SERVER_DB],
  ["CI_DB", CI_DB],
])("%s refuses every redirect and every other database", (_, spec) => {
  it.each(REFUSED_URLS.map((r) => [r.label, r] as const))("refuses %s", (_label, r) => {
    expect(dbTargetProblem(r.url, spec, r.env ?? {})).not.toBeNull();
  });

  it("never puts the password or an env value in a reason", () => {
    const plain = REFUSED_URLS.map((r) => dbTargetProblem(r.url.replace("u:p", "u:hunter2pass"), spec, r.env ?? {}) ?? "");
    const overridden = REFUSED_URLS.map((r) => dbTargetProblem(r.url, spec, { PGHOST: "secret-host-value" }) ?? "");
    for (const leaked of ["hunter2pass", "secret-host-value"]) expect([...plain, ...overridden].join("\n")).not.toContain(leaked);
  });
});

describe("what the specs accept", () => {
  it.each([...ACCEPTED_BY_TESTING_ONLY, ...ACCEPTED_BY_BOTH])("TESTING_SERVER_DB accepts %s", (url) => {
    expect(dbTargetProblem(url, TESTING_SERVER_DB, {})).toBeNull();
  });
  it.each(ACCEPTED_BY_BOTH)("CI_DB accepts %s", (url) => {
    expect(dbTargetProblem(url, CI_DB, {})).toBeNull();
  });
  it.each(ACCEPTED_BY_TESTING_ONLY)("CI_DB refuses %s: that is what makes never against hourglass_test a checked rule", (url) => {
    expect(dbTargetProblem(url, CI_DB, {})).toMatch(/throwaway|database/);
  });
  it("refuses a .env.testing whose own database is a rehearsal copy before any allow rule", () => {
    expect(dbTargetProblem("postgres://u:p@localhost:54322/rehearsal_0123456789ab_1733500000000_abc123", TESTING_SERVER_DB, {})).toMatch(/rehearsal/);
  });
});

describe("the name constants agree with their other copies", () => {
  const samples = ["ci_1733500000000_abc123", "preview_1733500000000_abc123", "ci_1733500000000_ABC123", "ci_173350000000_abc123", "ci_1733500000000_abc12", "hourglass_test", "rehearsal_x"];
  it.each(samples)("%s: ci regex, throwaway regexes", (name) => {
    expect(THROWAWAY_DB_NAME.test(name)).toBe(THROWAWAY_NAME.test(name));
    expect(CI_DB_NAME.test(name)).toBe(THROWAWAY_NAME.test(name) && name.startsWith("ci_"));
  });
  it("a name from the factory's own generator matches", () => {
    expect(CI_DB_NAME.test(`ci_${Date.now()}_${randomBytes(3).toString("hex")}`)).toBe(true);
  });
  it("TESTING_DB_PORT is the guard's testing port, and the test database keeps its name", () => {
    expect(TESTING_DB_PORT).toBe(54322);
    expect(TESTING_DB_NAME).toBe("hourglass_test");
  });
});
