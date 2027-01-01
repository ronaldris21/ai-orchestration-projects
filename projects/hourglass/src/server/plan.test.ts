import { afterEach, describe, expect, it, vi } from "vitest";
import { billingHealth, startBillingWorker } from "@/server/billing";
import { billing, billingSettings, memberLimit, startBilling, workspacePlan } from "./plan";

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

function stripe(env: string, key: string) {
  vi.stubEnv("APP_ENV", env);
  vi.stubEnv("BILLING_PROVIDER", "stripe");
  vi.stubEnv("STRIPE_SECRET_KEY", key);
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_a1");
  vi.stubEnv("STRIPE_PRICES", "team_monthly=price_a1,team_yearly=price_b1");
}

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
    ["production", "sk_test_a1", "STRIPE_SECRET_KEY must be a live key"],
    ["testing", "sk_live_a1", "STRIPE_SECRET_KEY must be a test key"],
  ])("refuses stripe in %s with the key %s: %s", (env, key, why) => {
    stripe(env, key);
    expect(() => billingSettings()).toThrow(why);
    expect(() => billingSettings()).not.toThrow(key);
  });
});

describe("billing", () => {
  it.each([["production", "sk_live_a1"], ["testing", "sk_test_a1"]])("is Stripe in %s with a key that fits", (env, key) => {
    stripe(env, key);
    vi.stubEnv("DATABASE_URL", "postgres://nobody@127.0.0.1:1/none");
    const provider = billing()?.provider;
    expect(provider?.id).toBe("stripe");
    expect([provider?.priceId("team_yearly"), provider?.priceKey("price_a1")]).toEqual(["price_b1", "team_monthly"]);
  });

  it.each(["", "fake"])("is off when BILLING_PROVIDER is '%s': the test provider can't be paid yet", (value) => {
    vi.stubEnv("BILLING_PROVIDER", value);
    vi.stubEnv("APP_ENV", "testing");
    expect(billing()).toBeNull();
  });
});

describe("startBilling", () => {
  afterEach(() => {
    startBillingWorker([], () => {}).stop();
    Reflect.deleteProperty(globalThis, Symbol.for("billing.attention"));
    vi.useRealTimers();
  });

  it.each(["", "fake"])("with BILLING_PROVIDER '%s' starts nothing, and nothing is wrong", (value) => {
    vi.useFakeTimers();
    vi.stubEnv("BILLING_PROVIDER", value);
    vi.stubEnv("APP_ENV", "testing");
    const write = vi.fn();
    startBilling(write);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(3_600_000);
    expect(billingHealth()).toEqual({ ok: true });
    expect(write).not.toHaveBeenCalled();
  });

  it("starts one worker for a provider", () => {
    vi.useFakeTimers();
    stripe("testing", "sk_test_a1");
    vi.stubEnv("DATABASE_URL", "postgres://nobody@127.0.0.1:1/none");
    startBilling(vi.fn());
    startBilling(vi.fn());
    expect(vi.getTimerCount()).toBe(1);
    expect(billingHealth()).toEqual({ ok: true });
  });

  it("writes a line instead of throwing, whatever is wrong", () => {
    stripe("testing", "sk_live_canary7f3a");
    const write = vi.fn<(line: string) => void>();
    startBilling(write);
    expect(write).toHaveBeenCalledOnce();
    expect(JSON.parse(write.mock.calls[0]![0])).toMatchObject({ level: "error", evt: "billing_failed", step: "start", code: "internal" });
    expect(write.mock.calls[0]![0]).not.toContain("canary7f3a");
    expect(billingHealth()).toEqual({ ok: false });
  });
});
