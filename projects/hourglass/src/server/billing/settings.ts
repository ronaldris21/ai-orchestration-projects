import "server-only";

export type BillingSettings =
  | { provider: "off" }
  | { provider: "fake"; startsAt: string | null }
  | { provider: "stripe"; key: string; webhookSecret: string; prices: Record<string, string[]>; live: boolean };

type Env = Readonly<Record<string, string | undefined>>;
type Options = {
  /** The caller's decision, from an allow-list of environments. */
  fakeAllowed: boolean;
  /** Real money: only a live key fits, and anywhere else only a test key. */
  live: boolean;
  /** Every price of the catalog. Each needs an id at the provider. */
  priceKeys: readonly string[];
};
type StripeSetting = "STRIPE_SECRET_KEY" | "STRIPE_WEBHOOK_SECRET" | "STRIPE_PRICES";

const valueOf = (env: Env, name: string): string => env[name]?.trim() ?? "";

const PRICE_ID = /^price_[A-Za-z0-9]+$/;
/** `org` is a key for all accounts of an organization. */
const LIVE_KEY = /^[sr]k_(org_)?live_/;

/** `a=<id>|<older id>,b=<id>`. null: a key is missing, unknown or repeated, or an id is wrong or used twice. */
function readPrices(value: string, keys: readonly string[]): Record<string, string[]> | null {
  const entries = value.split(",").map((part) => {
    const [key = "", ids = "", ...rest] = part.split("=").map((s) => s.trim());
    return { key, ids: rest.length > 0 ? [] : ids.split("|").map((id) => id.trim()) };
  });
  const ids = entries.flatMap((e) => e.ids);
  const sameKeys = entries.length === keys.length && keys.every((key) => entries.some((e) => e.key === key));
  const goodIds = entries.every((e) => e.ids.length > 0) && ids.every((id) => PRICE_ID.test(id)) && new Set(ids).size === ids.length;
  return sameKeys && goodIds ? Object.fromEntries(entries.map((e) => [e.key, e.ids])) : null;
}

function stripeSettings(env: Env, o: Options): BillingSettings {
  const value = (name: StripeSetting) => valueOf(env, name);
  const rules: Record<StripeSetting, { valid: (v: string) => boolean; must: string }> = {
    STRIPE_SECRET_KEY: {
      valid: (v) => (o.live ? /^[sr]k_live_\w+$/ : /^[sr]k_test_\w+$/).test(v),
      must: o.live ? "be a live key in production" : "be a test key outside production",
    },
    STRIPE_WEBHOOK_SECRET: { valid: (v) => /^whsec_[\x21-\x7e]+$/.test(v), must: "be a signing secret" },
    STRIPE_PRICES: { valid: (v) => readPrices(v, o.priceKeys) !== null, must: `give each of these prices its own id, and no other: ${o.priceKeys.join(", ")}` },
  };
  const names = Object.keys(rules) as StripeSetting[];
  const missing = names.filter((name) => value(name) === "");
  if (missing.length > 0) throw new Error(`BILLING_PROVIDER is stripe, but these settings are missing: ${missing.join(", ")}.`);
  const wrong = names.filter((name) => !rules[name].valid(value(name)));
  if (wrong.length > 0) throw new Error(wrong.map((name) => `${name} must ${rules[name].must}.`).join(" "));
  return {
    provider: "stripe",
    key: value("STRIPE_SECRET_KEY"),
    webhookSecret: value("STRIPE_WEBHOOK_SECRET"),
    prices: readPrices(value("STRIPE_PRICES"), o.priceKeys) ?? {},
    live: o.live,
  };
}

function isInstant(value: string): boolean {
  const time = Date.parse(value);
  return !Number.isNaN(time) && new Date(time).toISOString() === value.replace("Z", ".000Z");
}

function fakeSettings(env: Env, o: Options): BillingSettings {
  if (!o.fakeAllowed || o.live) throw new Error("BILLING_PROVIDER=fake is not allowed in this environment: anyone could take a plan without paying.");
  const startsAt = valueOf(env, "BILLING_FAKE_STARTS_AT");
  if (startsAt === "") return { provider: "fake", startsAt: null };
  if (!isInstant(startsAt)) throw new Error("BILLING_FAKE_STARTS_AT must be an instant like 2031-01-31T00:00:00Z.");
  return { provider: "fake", startsAt };
}

/**
 * Throws an Error that names settings, never values. Empty counts as unset. The deploy rehearsal runs on a copy of
 * real data, so it gets no provider whatever the caller says.
 *
 * A live key has no business outside production, used or not. In production it doesn't matter while billing is off:
 * emptying BILLING_PROVIDER is the emergency switch, and the app has to start then.
 */
export function readBillingSettings(env: Env, o: Options): BillingSettings {
  if (!o.live && LIVE_KEY.test(valueOf(env, "STRIPE_SECRET_KEY"))) throw new Error("STRIPE_SECRET_KEY must be a test key outside production, also while billing is off.");
  const provider = valueOf(env, "BILLING_PROVIDER");
  if (provider === "") return { provider: "off" };
  if (provider !== "fake" && provider !== "stripe") throw new Error("BILLING_PROVIDER must be fake or stripe, or unset to turn billing off.");
  if (env.APP_ENV === "rehearsal") throw new Error("BILLING_PROVIDER must be unset in the deploy rehearsal.");
  return provider === "stripe" ? stripeSettings(env, o) : fakeSettings(env, o);
}
