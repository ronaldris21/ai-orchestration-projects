import { describe, expect, it } from "vitest";
import { readBillingSettings } from "./settings";

const CANARY = "canary7f3a";
const stripe = {
  BILLING_PROVIDER: "stripe",
  STRIPE_SECRET_KEY: `sk_test_${CANARY}`,
  STRIPE_WEBHOOK_SECRET: `whsec_${CANARY}`,
  STRIPE_PRICES: `team_monthly=price_new${CANARY}|price_old${CANARY},team_yearly=price_year${CANARY}`,
};
type Env = Record<string, string | undefined>;
type Options = Partial<Parameters<typeof readBillingSettings>[1]>;
const read = (env: Env, o: Options = {}) => readBillingSettings(env, { fakeAllowed: false, live: false, priceKeys: ["team_monthly", "team_yearly"], ...o });
function refusal(env: Env, o?: Options): string {
  try {
    read(env, o);
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error("the settings were accepted");
}

describe("readBillingSettings", () => {
  it.each([{}, { BILLING_PROVIDER: "" }, { BILLING_PROVIDER: "  " }, { ...stripe, BILLING_PROVIDER: undefined }])("is off without a provider", (env) => {
    expect(read(env)).toEqual({ provider: "off" });
  });

  it("reads the stripe settings, with the price we sell first", () => {
    expect(read(stripe)).toEqual({
      provider: "stripe",
      key: stripe.STRIPE_SECRET_KEY,
      webhookSecret: stripe.STRIPE_WEBHOOK_SECRET,
      prices: { team_monthly: [`price_new${CANARY}`, `price_old${CANARY}`], team_yearly: [`price_year${CANARY}`] },
      live: false,
    });
  });

  it.each(["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "STRIPE_PRICES"])("names %s when it is missing or empty, and only that one", (name) => {
    for (const value of [undefined, "", " "]) {
      const message = refusal({ ...stripe, [name]: value });
      expect(message.match(/STRIPE_\w+/g)).toEqual([name]);
      expect(message).not.toContain(CANARY);
    }
  });

  it("names everything that is missing at once", () => {
    expect(refusal({ BILLING_PROVIDER: "stripe" })).toMatch(/STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, STRIPE_PRICES/);
  });

  it.each([
    ["BILLING_PROVIDER", CANARY],
    ["BILLING_PROVIDER", "Stripe"],
    ["STRIPE_SECRET_KEY", CANARY],
    ["STRIPE_SECRET_KEY", `pk_test_${CANARY}`],
    ["STRIPE_SECRET_KEY", `sk_test_${CANARY}\nX-Other: 1`],
    ["STRIPE_WEBHOOK_SECRET", CANARY],
    ["STRIPE_PRICES", CANARY],
    ["STRIPE_PRICES", `team_monthly=price_${CANARY}`],
    ["STRIPE_PRICES", `${stripe.STRIPE_PRICES},${CANARY}=price_b`],
    ["STRIPE_PRICES", `${stripe.STRIPE_PRICES},team_yearly=price_b${CANARY}`],
    ["STRIPE_PRICES", `team_monthly=price_${CANARY},team_yearly=price_${CANARY}`],
    ["STRIPE_PRICES", `team_monthly=price_${CANARY}|,team_yearly=price_b`],
    ["STRIPE_PRICES", `team_monthly=${CANARY},team_yearly=price_b`],
  ])("refuses a wrong %s without showing it: %j", (name, value) => {
    const message = refusal({ ...stripe, [name]: value });
    expect(message).toContain(name);
    expect(message).not.toContain(value);
    expect(message).not.toContain(CANARY);
  });

  it.each([
    ["sk_test_", false],
    ["rk_test_", false],
    ["sk_live_", true],
    ["rk_live_", true],
  ])("a key that starts with %s fits only where live is %s", (prefix, live) => {
    const env = { ...stripe, STRIPE_SECRET_KEY: `${prefix}${CANARY}` };
    expect(read(env, { live })).toMatchObject({ provider: "stripe", live });
    const message = refusal(env, { live: !live });
    expect(message).toMatch(/STRIPE_SECRET_KEY/);
    expect(message).not.toContain(CANARY);
  });
});

describe("a live key", () => {
  const providers = [undefined, "", " ", "fake", "stripe"];
  const prefixes = ["sk_live_", "rk_live_", "sk_org_live_"];
  const withLiveKey = (prefix: string, provider: string | undefined) => ({ ...stripe, BILLING_PROVIDER: provider, STRIPE_SECRET_KEY: ` ${prefix}${CANARY}` });

  it.each(prefixes.flatMap((prefix) => providers.map((provider) => [prefix, provider] as const)))("%s outside production stops the start, with BILLING_PROVIDER %j", (prefix, provider) => {
    const message = refusal(withLiveKey(prefix, provider), { fakeAllowed: true });
    expect(message).toMatch(/^STRIPE_SECRET_KEY must be a test key outside production/);
    expect(message).not.toContain(CANARY);
    expect(message).not.toContain(prefix);
  });

  // Emptying BILLING_PROVIDER is how billing is switched off in an emergency. The app has to start then.
  it.each(["sk_live_", "rk_live_"])("%s in production doesn't stop the start while billing is off", (prefix) => {
    for (const provider of [undefined, "", " "]) expect(read(withLiveKey(prefix, provider), { live: true })).toEqual({ provider: "off" });
  });

  it("a test key stops no start while billing is off", () => {
    for (const live of [false, true]) expect(read({ ...stripe, BILLING_PROVIDER: "" }, { live })).toEqual({ provider: "off" });
  });
});

describe("the test provider", () => {
  const fake = { BILLING_PROVIDER: "fake" };

  it("only where the caller allows it", () => {
    expect(read(fake, { fakeAllowed: true })).toEqual({ provider: "fake", startsAt: null });
    expect(refusal(fake)).toMatch(/BILLING_PROVIDER/);
  });

  it("never where money is real, whatever the caller allows", () => {
    expect(refusal(fake, { fakeAllowed: true, live: true })).toMatch(/BILLING_PROVIDER/);
  });

  it("takes the day from which it sells", () => {
    expect(read({ ...fake, BILLING_FAKE_STARTS_AT: "2031-02-28T00:00:00Z" }, { fakeAllowed: true })).toEqual({ provider: "fake", startsAt: "2031-02-28T00:00:00Z" });
  });

  it.each([CANARY, "2031-02-28", "2031-02-30T00:00:00Z", "28 Feb 2031"])("refuses a wrong BILLING_FAKE_STARTS_AT without showing it: %s", (value) => {
    const message = refusal({ ...fake, BILLING_FAKE_STARTS_AT: value }, { fakeAllowed: true });
    expect(message).toContain("BILLING_FAKE_STARTS_AT");
    expect(message).not.toContain(value);
  });
});

it("refuses every provider in the deploy rehearsal, which runs on a copy of real data", () => {
  for (const env of [stripe, { BILLING_PROVIDER: "fake" }]) {
    expect(refusal({ ...env, APP_ENV: "rehearsal" }, { fakeAllowed: true })).toMatch(/BILLING_PROVIDER.*rehearsal/);
  }
  expect(read({ APP_ENV: "rehearsal" })).toEqual({ provider: "off" });
});
