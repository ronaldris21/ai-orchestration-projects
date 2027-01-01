import { afterEach, describe, expect, it, vi } from "vitest";
import { billingSettings, memberLimit, workspacePlan } from "./plan";

afterEach(() => {
  vi.unstubAllEnvs();
});

/** Fails the test on any use. */
const untouched = new Proxy({} as Parameters<typeof workspacePlan>[0], {
  get: (_, name) => {
    throw new Error(`the database was used: ${String(name)}`);
  },
});

describe("workspacePlan without a provider", () => {
  it("keeps everything for every workspace, without a query", async () => {
    vi.stubEnv("BILLING_PROVIDER", "");
    const state = await workspacePlan(untouched, { id: "any" });
    expect(state).toMatchObject({ source: "legacy", plan: { key: "early", gives: { maxMembers: null } }, notice: null });
    expect(await memberLimit(untouched, "any")).toBeNull();
  });

  it("asks the database once there is one", async () => {
    vi.stubEnv("BILLING_PROVIDER", "fake");
    vi.stubEnv("APP_ENV", "testing");
    await expect(workspacePlan(untouched, { id: "any" })).rejects.toThrow("the database was used");
  });
});

describe("billingSettings", () => {
  it.each(["development", "testing", "e2e", "preview"])("allows the test provider in %s", (env) => {
    vi.stubEnv("BILLING_PROVIDER", "fake");
    vi.stubEnv("APP_ENV", env);
    expect(billingSettings()).toEqual({ provider: "fake", startsAt: null });
  });

  it.each(["production", "rehearsal", "", "Development", "staging", undefined])("refuses the test provider when APP_ENV is %s", (env) => {
    vi.stubEnv("BILLING_PROVIDER", "fake");
    vi.stubEnv("APP_ENV", env);
    expect(() => billingSettings()).toThrow(/BILLING_PROVIDER/);
  });

  it.each([
    ["production", "sk_live_a1", "not built yet"],
    ["testing", "sk_test_a1", "not built yet"],
    ["production", "sk_test_a1", "STRIPE_SECRET_KEY must be a live key"],
    ["testing", "sk_live_a1", "STRIPE_SECRET_KEY must be a test key"],
  ])("refuses stripe in %s with the key %s: %s", (env, key, why) => {
    vi.stubEnv("APP_ENV", env);
    vi.stubEnv("BILLING_PROVIDER", "stripe");
    vi.stubEnv("STRIPE_SECRET_KEY", key);
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_a1");
    vi.stubEnv("STRIPE_PRICES", "team_monthly=price_a1,team_yearly=price_b1");
    expect(() => billingSettings()).toThrow(why);
    expect(() => billingSettings()).not.toThrow(key);
  });
});
