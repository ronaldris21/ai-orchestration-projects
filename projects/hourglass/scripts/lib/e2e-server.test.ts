// CLK-180: the deploy's release gate runs the e2e suite against the release image, so the image must get the same app
// settings as CI's e2e server. S4-R2's gate failed every CSP spec because only CI's server had HOURGLASS_CSP=enforce.
import { describe, expect, it } from "vitest";
import { startThrowawayApp } from "./deploy/docker";
import type { RunResult } from "./deploy/exec";
import { E2E_SERVER_SETTINGS } from "./e2e-server";
import { standaloneEnv } from "./server";

const PER_INSTANCE = new Set(["PATH", "PORT", "HOSTNAME", "APP_URL", "BETTER_AUTH_URL", "BETTER_AUTH_SECRET", "DATABASE_URL"]);

// Settings CI's e2e server has and the release gate leaves out on purpose, each with its reason.
const CI_ONLY: Record<string, string> = {
  AUTH_RATE_LIMIT_PROFILE:
    "deploy code never passes it (src/lib/rate-limit-profile.test.ts); the gate's fresh container stays inside the standard sign-up limit (CLK-102)",
};

const CI = "ci_1733500000000_abc123";

function ciE2eSettings(): Record<string, string> {
  const env = standaloneEnv({ databaseUrl: "postgres://u:p@127.0.0.1:54322/x", appEnv: "e2e", rateLimitProfile: "e2e" }, "http://127.0.0.1:3333", "s");
  return Object.fromEntries(Object.entries(env).filter(([name]) => !PER_INSTANCE.has(name) && !(name in CI_ONLY)));
}

async function releaseGateSettings(): Promise<Record<string, string>> {
  const argv: string[][] = [];
  const run = (async (_cmd: string, args: readonly string[]): Promise<RunResult> => {
    argv.push([...args]);
    return { code: 0, out: "", err: "" };
  }) as never;
  await startThrowawayApp("0123456789abcdef0123456789abcdef01234567", CI, `postgres://u:p@db-test:5432/${CI}`, "regression", {
    run,
    claim: async () => ({ port: 3333, release: async () => {} }),
  });
  const args = argv.find((a) => a[0] === "run") ?? [];
  const settings: Record<string, string> = {};
  args.forEach((a, i) => {
    if (args[i - 1] !== "-e") return;
    const eq = a.indexOf("=");
    const name = eq < 0 ? a : a.slice(0, eq);
    if (!PER_INSTANCE.has(name)) settings[name] = a.slice(eq + 1);
  });
  return settings;
}

describe("the release gate's container and CI's e2e server", () => {
  it("get the same app settings, both ways, apart from per-instance values and the listed CI-only ones", async () => {
    expect(await releaseGateSettings()).toEqual(ciE2eSettings());
  });

  it("both enforce the script CSP, the mode the CSP specs assert", async () => {
    expect(E2E_SERVER_SETTINGS.HOURGLASS_CSP).toBe("enforce");
    expect((await releaseGateSettings()).HOURGLASS_CSP).toBe("enforce");
  });

  it("each CI-only setting is one CI's server really has, with a reason", () => {
    const env = standaloneEnv({ databaseUrl: "x", appEnv: "e2e", rateLimitProfile: "e2e" }, "u", "s");
    for (const [name, why] of Object.entries(CI_ONLY)) {
      expect(env).toHaveProperty(name);
      expect(why.length).toBeGreaterThan(20);
    }
  });
});
