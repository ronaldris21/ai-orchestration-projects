import { afterEach, describe, expect, it, vi } from "vitest";
import * as cdExec from "./cd/exec";
import { forbiddenEnvNames } from "./release-env";
import * as repo from "./repo";

afterEach(() => vi.unstubAllEnvs());

describe("childEnv", () => {
  it("drops every app and database setting, TEST_ADMIN_DATABASE_URL included, and keeps the rest", () => {
    for (const name of ["DATABASE_URL", "TEST_ADMIN_DATABASE_URL", "POSTGRES_PASSWORD", "BETTER_AUTH_SECRET", "HOURGLASS_X", "KEPT"]) vi.stubEnv(name, "x");
    const env = repo.childEnv({ APP_ENV: "development" });
    for (const name of ["DATABASE_URL", "TEST_ADMIN_DATABASE_URL", "POSTGRES_PASSWORD", "BETTER_AUTH_SECRET", "HOURGLASS_X"]) expect(env, name).not.toHaveProperty(name);
    expect(env).toMatchObject({ KEPT: "x", APP_ENV: "development", CI: "1", NO_COLOR: "1" });
  });

  it("the release gate's tests refuse to run with TEST_ADMIN_DATABASE_URL", () => {
    expect(forbiddenEnvNames({ TEST_ADMIN_DATABASE_URL: "x", PATH: "x" })).toEqual(["TEST_ADMIN_DATABASE_URL"]);
  });
});

it("the deploy side gets the same functions from cd/exec.ts as before", () => {
  for (const name of ["git", "mainCheckout", "projectPrefix", "sharedProjectDir", "childEnv", "runLogged"] as const) expect(cdExec[name], name).toBe(repo[name]);
});
