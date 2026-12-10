import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { rateLimitProfile } from "./rate-limit-profile";

describe("rateLimitProfile", () => {
  it("is standard when unset or empty, whatever the environment", () => {
    for (const APP_ENV of ["production", "testing", "development", "e2e", "preview", undefined]) {
      expect(rateLimitProfile({ APP_ENV })).toBe("standard");
      expect(rateLimitProfile({ APP_ENV, AUTH_RATE_LIMIT_PROFILE: "" })).toBe("standard");
    }
  });

  it("is e2e on the throwaway e2e and preview servers", () => {
    expect(rateLimitProfile({ APP_ENV: "e2e", AUTH_RATE_LIMIT_PROFILE: "e2e" })).toBe("e2e");
    expect(rateLimitProfile({ APP_ENV: "preview", AUTH_RATE_LIMIT_PROFILE: "e2e" })).toBe("e2e");
  });

  it.each(["production", "testing"])("refuses to boot with the e2e profile when APP_ENV=%s", (APP_ENV) => {
    expect(() => rateLimitProfile({ APP_ENV, AUTH_RATE_LIMIT_PROFILE: "e2e" })).toThrow(
      new RegExp(`only for throwaway e2e and preview servers; refusing to start with APP_ENV=${APP_ENV}`),
    );
  });

  it("refuses any other long-lived or missing environment too", () => {
    for (const APP_ENV of ["development", "build", "", undefined]) {
      expect(() => rateLimitProfile({ APP_ENV, AUTH_RATE_LIMIT_PROFILE: "e2e" })).toThrow(/refusing to start/);
    }
  });

  it("rejects unknown profile names instead of ignoring them", () => {
    expect(() => rateLimitProfile({ APP_ENV: "e2e", AUTH_RATE_LIMIT_PROFILE: "off" })).toThrow(/must be unset or "e2e"/);
  });
});

describe("only the throwaway servers ever set the profile", () => {
  const root = join(__dirname, "..", "..");
  const files = (dir: string): string[] =>
    readdirSync(join(root, dir)).flatMap((name) => {
      const path = join(dir, name);
      return statSync(join(root, path)).isDirectory() ? files(path) : [path];
    });
  const mentions = (pattern: RegExp) =>
    ["scripts", "infra", "Dockerfile", ".env.example"]
      .flatMap((p) => (statSync(join(root, p)).isDirectory() ? files(p) : [p]))
      .filter((f) => !f.endsWith(".test.ts") && pattern.test(readFileSync(join(root, f), "utf8")))
      .map((f) => relative(".", f));

  it("deploy, Docker and env files never pass AUTH_RATE_LIMIT_PROFILE; only the standalone launcher does", () => {
    expect(mentions(/AUTH_RATE_LIMIT_PROFILE/)).toEqual(["scripts/lib/server.ts"]);
  });

  it("the launcher is asked for it only by the e2e runners' CI_E2E_SERVER and the preview command", () => {
    expect(mentions(/rateLimitProfile/).sort()).toEqual(["scripts/lib/e2e-server.ts", "scripts/lib/preview.ts", "scripts/lib/server.ts"]);
    const preview = readFileSync(join(root, "scripts/lib/preview.ts"), "utf8");
    const calls = preview.split("\n").filter((line) => line.includes("rateLimitProfile"));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('appEnv: "preview"');
  });
});
