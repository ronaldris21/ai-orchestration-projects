// CLK-457 and CLK-462: Stripe's events from the address to our copy, with the real settings, adapter, route and log. The
// events are signed here by hand and Stripe's API is a script: nothing leaves this machine.
import { createHmac } from "node:crypto";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { createMigratedThrowawayDb, type ThrowawayDb } from "../../scripts/lib/db";

const held = vi.hoisted(() => ({ later: [] as (() => Promise<void>)[] }));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: (run: () => Promise<void>) => void held.later.push(run) }));
const { POST } = await import("@/app/api/billing/webhook/[provider]/route");

const { startBillingWorker } = await import("@/server/billing");
const { startBilling } = await import("@/server/plan");

const { billingCheckouts, billingEvents, billingSubscriptions, workspaces } = schema;
const CANARY = "canary7f3a";
const KEY = ["sk", "test", CANARY].join("_");
const SECRET = ["whsec", CANARY].join("_");
const ADDRESS = `${CANARY}@example.test`;
const T = 1_900_000_000;

let own: ThrowawayDb;
let sql: postgres.Sql;
let db: ReturnType<typeof drizzle<typeof schema>>;
const lines: string[] = [];
const api = vi.fn<typeof fetch>();
beforeAll(async () => {
  own = await createMigratedThrowawayDb("ci");
  sql = postgres(own.url, { max: 4, onnotice: () => {} });
  db = drizzle(sql, { schema });
  const env = { APP_ENV: "testing", DATABASE_URL: own.url, BILLING_PROVIDER: "stripe", STRIPE_SECRET_KEY: KEY, STRIPE_WEBHOOK_SECRET: SECRET, STRIPE_PRICES: "team_monthly=price_m,team_yearly=price_y" };
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  vi.stubGlobal("fetch", api);
  vi.spyOn(process.stderr, "write").mockImplementation((line) => (lines.push(String(line)), true));
});
afterAll(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await sql?.end();
  await own?.drop();
});
beforeEach(async () => {
  [lines.length, held.later] = [0, []];
  api.mockReset().mockRejectedValue(new Error(`refused for ${ADDRESS}`));
  await db.delete(billingEvents);
  await db.delete(billingSubscriptions);
});

const now = () => Math.floor(Date.now() / 1000);
/** Stripe's header: the time, and the signature over it and the exact body. */
const header = (body: string, { at = now(), secret = SECRET, scheme = "v1" } = {}) => `t=${at},${scheme}=${createHmac("sha256", secret).update(`${at}.${body}`).digest("hex")}`;
const event = (id = "evt_1a", over: object = {}) =>
  JSON.stringify({ id, object: "event", type: "customer.subscription.created", created: T, livemode: false, data: { object: { object: "subscription", id: "sub_1a", status: "active", receipt_email: ADDRESS } }, ...over });
const post = (body: string, signature: string) =>
  POST(new Request("https://app.test/api/billing/webhook/stripe", { method: "POST", body, headers: { "stripe-signature": signature } }), { params: Promise.resolve({ provider: "stripe" }) });
const signed = (body: string) => post(body, header(body));
const afterwards = async () => {
  for (const run of held.later.splice(0)) await run();
};
const subscription = (reference: string) => ({
  id: "sub_1a", object: "subscription", cancel_at: null, cancel_at_period_end: false, created: T, customer: `cus_${CANARY}`, ended_at: null, livemode: false,
  metadata: { reference }, status: "trialing", trial_end: T + 1_209_600, customer_email: ADDRESS,
  items: { object: "list", data: [{ id: "si_1a", object: "subscription_item", current_period_end: T + 1_209_600, quantity: 3, price: { id: "price_m", currency: "usd", unit_amount: 731_731, recurring: { interval: "month", interval_count: 1, usage_type: "licensed" } } }] },
});
const stripeSays = (body: unknown, status = 200) => api.mockImplementation(async () => Response.json(body, { status }));
async function purchase() {
  const [ws] = await db.insert(workspaces).values({ name: "Acme" }).returning({ id: workspaces.id });
  const [checkout] = await db.insert(billingCheckouts).values({ workspaceId: ws!.id, provider: "stripe", priceKey: "team_monthly", seats: 3, trialDays: 14, expiresAt: new Date() }).returning({ id: billingCheckouts.id });
  return { workspaceId: ws!.id, reference: checkout!.id };
}
const copies = () => db.select().from(billingSubscriptions);
const events = () => db.select().from(billingEvents);

it("S3: a signed event is stored, answered with 200, and our copy is what Stripe's API says", async () => {
  const { workspaceId, reference } = await purchase();
  stripeSays(subscription(reference));
  expect((await signed(event())).status).toBe(200);
  expect(api).not.toHaveBeenCalled();
  await afterwards();
  expect(api.mock.calls.map(([url]) => String(url))).toEqual(["https://api.stripe.com/v1/subscriptions/sub_1a"]);
  // The event said "active". It isn't believed.
  expect(await copies()).toEqual([expect.objectContaining({ workspaceId, status: "trialing", seats: 3, priceKey: "team_monthly", trialEnd: new Date((T + 1_209_600) * 1000) })]);
  expect(await events()).toEqual([expect.objectContaining({ eventId: "evt_1a", outcome: "applied", attempts: 1 })]);
});

describe("S4: 400, no row and no work for", () => {
  const body = event();
  it.each<[string, () => [string, string]]>([
    ["a forged signature", () => [body, header(body, { secret: "whsec_other" })]],
    ["one byte changed", () => [body.replace("sub_1a", "sub_1b"), header(body)]],
    ["301 seconds old", () => [body, header(body, { at: now() - 301 })]],
    ["only a v0", () => [body, header(body, { scheme: "v0" })]],
    ["no signature", () => [body, ""]],
    ["no JSON and no good signature", () => ["not json", `t=${now()},v1=${"0".repeat(64)}`]],
  ])("%s", async (_, make) => {
    const res = await post(...make());
    expect([res.status, await res.text()]).toEqual([400, ""]);
    expect(await events()).toEqual([]);
    expect([held.later.length, api.mock.calls.length]).toEqual([0, 0]);
  });
});

it("signed by Stripe, but no JSON, is 500 and not 400: the event is real, and Stripe sends it again", async () => {
  expect((await signed("not json")).status).toBe(500);
  expect(await events()).toEqual([]);
  expect(JSON.parse(lines[0]!)).toMatchObject({ level: "error", evt: "billing_failed", provider: "stripe", step: "receive", code: "bad-answer" });
});

it("S6: the same event twice is one row and one question", async () => {
  const { reference } = await purchase();
  stripeSays(subscription(reference));
  expect((await signed(event())).status).toBe(200);
  await afterwards();
  expect((await signed(event())).status).toBe(200);
  await afterwards();
  expect(await events()).toHaveLength(1);
  expect(api).toHaveBeenCalledOnce();
});

it("a wrong key ends nobody's plan: a 401 is tried again, and a 404 leaves the copy as it is", async () => {
  const { reference } = await purchase();
  stripeSays(subscription(reference));
  await signed(event());
  await afterwards();
  const before = await copies();
  stripeSays({ error: { message: `Invalid API Key: ${KEY}` } }, 401);
  await signed(event("evt_2b"));
  await afterwards();
  stripeSays({ error: { code: "resource_missing", message: `No such subscription for ${ADDRESS}` } }, 404);
  await signed(event("evt_3c"));
  await afterwards();
  expect(await copies()).toEqual(before);
  const outcome = async (id: string) => (await db.select({ outcome: billingEvents.outcome }).from(billingEvents).where(eq(billingEvents.eventId, id)))[0]?.outcome;
  expect([await outcome("evt_2b"), await outcome("evt_3c")]).toEqual([null, "unknown_subscription"]);
});

it("the jobs of the app handle what is due, turn after turn, and count it", async () => {
  const { reference } = await purchase();
  const due = (eventId: string, subscriptionId: string) => db.insert(billingEvents).values({ provider: "stripe", type: "t", eventId, subscriptionId, receivedAt: new Date(0), dueAt: new Date(0) });
  const outcomes = async () => Object.fromEntries((await events()).map((e) => [e.eventId, e.outcome]));
  const written: string[] = [];
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  try {
    stripeSays({ error: { code: "resource_missing" } }, 404);
    await due("evt_gone", "sub_gone");
    startBilling((line) => void written.push(line));
    await vi.advanceTimersByTimeAsync(5_000);
    await vi.waitFor(async () => expect(await outcomes()).toEqual({ evt_gone: "unknown_subscription" }));

    stripeSays(subscription(reference));
    await due("evt_next", "sub_1a");
    await vi.advanceTimersByTimeAsync(30_000);
    await vi.waitFor(async () => expect(await outcomes()).toEqual({ evt_gone: "unknown_subscription", evt_next: "applied" }));
    expect(await copies()).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(25_000);
    await vi.waitFor(() => expect(written.map((line) => JSON.parse(line))).toContainEqual(expect.objectContaining({ evt: "billing_attention", unassignedLastDay: 1, gaveUpLastDay: 0, oldestDueSeconds: null })));
  } finally {
    startBillingWorker([], () => {}).stop();
    vi.useRealTimers();
  }
});

it("S27: the key, the secret, an address, an amount and Stripe's words are in no line, row or answer", async () => {
  const { workspaceId, reference } = await purchase();
  const answers: string[] = [];
  const send = async (id: string, body = event(id)) => {
    const res = await signed(body);
    answers.push(`${res.status} ${await res.text()} ${JSON.stringify([...res.headers])}`);
    await afterwards();
  };
  stripeSays(subscription(reference));
  await send("evt_ok");
  stripeSays({ error: { message: `${KEY} ${ADDRESS}` } }, 402);
  await send("evt_refused");
  api.mockRejectedValue(new Error(`${KEY} ${ADDRESS}`));
  await send("evt_network");
  stripeSays({ error: { code: "resource_missing", message: ADDRESS } }, 404);
  await send("evt_missing");
  stripeSays({ ...subscription(ADDRESS), id: "sub_2b" });
  await send("evt_foreign");
  await send("evt_shape", event("evt_shape", { type: ADDRESS }));
  // Unsigned ones get one line a minute, and the tests above have sent some.
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 120_000 });
  await post(event("evt_forged"), `t=${now()},v1=${CANARY}`);
  vi.useRealTimers();

  const logged = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
  expect(logged.map((l) => [l.evt, l.code])).toEqual([
    ["billing_synced", null],
    ["billing_retry", "http-402"],
    ["billing_retry", "network"],
    ["billing_unknown_subscription", "not-found"],
    ["billing_unknown_subscription", "no-reference"],
    ["billing_failed", "bad-answer"],
    ["billing_unsigned", null],
  ]);
  expect(logged[0]).toMatchObject({ eventId: "evt_ok", subscriptionId: "sub_1a", workspaceId, status: "trialing" });
  const everything = [...lines, ...answers, JSON.stringify(await events())].join("\n");
  for (const secret of [CANARY, KEY, SECRET, "731731", reference]) expect(everything).not.toContain(secret);
});
