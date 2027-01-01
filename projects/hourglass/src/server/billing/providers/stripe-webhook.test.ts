import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProviderError } from "../provider";
import { readStripeWebhook } from "./stripe-webhook";

// In parts, so that no secret scanner takes them for real ones.
const SECRET = ["whsec", "madeUpForTheseTests"].join("_");
const T = 1_900_000_000;

// The signatures below were made with the openssl command (4.1.1), not with our code:
//   printf '%s.%s' 1900000000 "$BODY" | openssl dgst -sha256 -hmac "$SECRET"
// BEFORE is the same bytes signed with the secret that was valid before this one ("whsec" + "_theSecretBeforeIt").
// The é and the blanks are there because a body that was decoded and written again would have other bytes.
const BODY =
  '{"id": "evt_1madeUp", "object": "event", "created": 1900000000, "livemode": false, "type": "customer.subscription.updated", "data": {"object": {"id": "sub_1madeUp", "object": "subscription", "description": "Café"}}}';
const GOOD = "5387404a5b56516eb068be2c015c2bf6375c2533cdc727f2892ed0097b11db35";
const BEFORE = "779c264a9657e1e285914103cee88d8592dcdf98521a7d7453a6557b4dddd658";
const NOT_JSON = "not json, canary7f3a";
const NOT_JSON_GOOD = "f78684e65465ebe9170ad165fab350ab51faffff2230fd726c8e68c01158b7d6";

const EVENT = { eventId: "evt_1madeUp", type: "customer.subscription.updated", occurredAt: new Date(T * 1000), subscriptionId: "sub_1madeUp" };
const bytes = (text: string) => new TextEncoder().encode(text);
const after = (seconds: number) => new Date((T + seconds) * 1000);

function read(header: string | null, o: { body?: string | Uint8Array; now?: Date; live?: boolean } = {}) {
  const { body = BODY, now = after(0), live = false } = o;
  const headers = new Headers(header === null ? {} : { "Stripe-Signature": header });
  return readStripeWebhook(typeof body === "string" ? bytes(body) : body, headers, now, { webhookSecret: SECRET, live });
}

/** For bodies whose shape is the question. The signature itself is proved with the vectors above. */
function readSigned(body: unknown, live = false) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return read(`t=${T},v1=${createHmac("sha256", SECRET).update(`${T}.${text}`).digest("hex")}`, { body: text, live });
}

function thrown(run: () => unknown): unknown {
  try {
    run();
  } catch (e) {
    return e;
  }
  throw new Error("nothing was thrown");
}

afterEach(() => vi.restoreAllMocks());

describe("the signature", () => {
  it("S3: takes what Stripe signed", () => {
    expect(read(`t=${T},v1=${GOOD}`)).toEqual(EVENT);
  });

  it("S4: refuses a body with one byte changed", () => {
    expect(read(`t=${T},v1=${GOOD}`, { body: BODY.replace("sub_1madeUp", "sub_2madeUp") })).toBeNull();
  });

  it("S4: refuses a signature with one digit changed", () => {
    expect(read(`t=${T},v1=${GOOD.slice(0, -1)}4`)).toBeNull();
  });

  it.each([
    [-301, false],
    [-300, true],
    [300, true],
    [300.9, true],
    [301, false],
    [86_400, false],
  ])("S4: %s s after it was signed, accepted: %s", (seconds, accepted) => {
    expect(read(`t=${T},v1=${GOOD}`, { now: after(seconds) })).toEqual(accepted ? EVENT : null);
  });

  it("S4: a newer time in the header doesn't make an old event fresh", () => {
    expect(read(`t=${T + 301},v1=${GOOD}`, { now: after(301) })).toBeNull();
  });

  it.each([
    ["the right one first", `t=${T},v1=${GOOD},v1=${BEFORE}`],
    ["the right one second", `t=${T},v1=${BEFORE},v1=${GOOD}`],
    ["something unreadable before it", `t=${T},v1=,v1=zz,v1=${GOOD}`],
  ])("S5: accepts one of several v1, %s", (_, header) => {
    expect(read(header)).toEqual(EVENT);
  });

  it("S5: refuses when none of several v1 is right", () => {
    expect(read(`t=${T},v1=${BEFORE},v1=${"0".repeat(64)}`)).toBeNull();
  });

  it.each([
    ["only v0", `t=${T},v0=${GOOD}`],
    ["v0 right and v1 wrong", `t=${T},v1=${BEFORE},v0=${GOOD}`],
    ["a scheme to come", `t=${T},v2=${GOOD}`],
  ])("S4: %s doesn't count", (_, header) => {
    expect(read(header)).toBeNull();
  });

  it("ignores the entries it doesn't know, in any order", () => {
    expect(read(`payload=a25aefc6, v1=${GOOD}, secret=whsec_****=x, v0=${BEFORE}, destination=we_1madeUp, t=${T}`)).toEqual(EVENT);
  });

  it.each(["tX", "t", "v1", ""])("ignores an entry without a value: %j", (entry) => {
    expect(read(`${entry},t=${T},v1=${GOOD}`)).toEqual(EVENT);
    expect(read(`t=${T},v1=${GOOD},${entry}`)).toEqual(EVENT);
  });

  it.each([
    ["no header", null],
    ["an empty header", ""],
    ["no time", `v1=${GOOD}`],
    ["two times", `t=${T},t=${T},v1=${GOOD}`],
    ["a time that isn't a whole number", `t=${T}.0,v1=${GOOD}`],
    ["a time below zero", `t=-${T},v1=${GOOD}`],
    ["a time that is no number", `t=NaN,v1=${GOOD}`],
    ["no signature", `t=${T}`],
    ["a short one", `t=${T},v1=${GOOD.slice(0, 62)}`],
    ["a long one", `t=${T},v1=${GOOD}00`],
    ["one that isn't hex", `t=${T},v1=${"x".repeat(64)}`],
  ])("refuses %s", (_, header) => {
    expect(read(header)).toBeNull();
  });

  it("S4: parses nothing before the check", () => {
    const parse = vi.spyOn(JSON, "parse");
    expect(read(`t=${T},v1=${GOOD}`, { body: NOT_JSON })).toBeNull();
    expect(read(`t=${T},v1=${NOT_JSON_GOOD}`, { body: NOT_JSON, now: after(301) })).toBeNull();
    expect(parse).not.toHaveBeenCalled();
  });
});

describe("the event", () => {
  const event = (o: object = {}) => ({ id: "evt_1a", object: "event", created: T, livemode: false, type: "customer.subscription.created", data: { object: { id: "sub_1a", object: "subscription" } }, ...o });

  it.each(["created", "updated", "deleted", "paused", "resumed"])("customer.subscription.%s names its subscription", (what) => {
    expect(readSigned(event({ type: `customer.subscription.${what}` }))).toMatchObject({ eventId: "evt_1a", subscriptionId: "sub_1a" });
  });

  it.each([
    ["another type", "invoice.paid", { object: { id: "in_1a", object: "invoice" } }],
    ["a type about a subscription that changes nothing for us", "customer.subscription.trial_will_end", { object: { id: "sub_1a", object: "subscription" } }],
    ["an object without an id, like a balance", "balance.available", { object: { object: "balance" } }],
  ])("%s has no subscription", (_, type, data) => {
    expect(readSigned(event({ type, data }))).toEqual({ eventId: "evt_1a", type, occurredAt: new Date(T * 1000), subscriptionId: null });
  });

  it("S28: an event of the other mode isn't ours", () => {
    expect(readSigned(event({ livemode: true }), false)).toBeNull();
    expect(readSigned(event({ livemode: false }), true)).toBeNull();
    expect(readSigned(event({ livemode: true }), true)).toMatchObject({ eventId: "evt_1a" });
  });

  // null would answer 400 to a real event. An error answers 500, and Stripe sends it again.
  it.each([
    ["not JSON", NOT_JSON],
    ["not an object", "[]"],
    ["a thin event", event({ object: "v2.core.event" })],
    ["no id", event({ id: undefined })],
    ["an id that is a path", event({ id: "evt_1/../canary7f3a" })],
    ["no date", event({ created: undefined })],
    ["a date in words", event({ created: "canary7f3a" })],
    ["no mode", event({ livemode: undefined })],
    ["a type with other signs", event({ type: "canary 7f3a" })],
    ["a type that is too long", event({ type: "a".repeat(101) })],
    ["no object", event({ data: {} })],
    ["another object", event({ data: { object: { id: "sub_1a", object: "customer" } } })],
    ["a subscription's id that is a path", event({ data: { object: { id: "sub_1a/canary7f3a", object: "subscription" } } })],
  ])("signed, but %s: an error in our words", (_, body) => {
    const error = thrown(() => readSigned(body));
    expect(error).toBeInstanceOf(ProviderError);
    expect(error).toMatchObject({ code: "bad-answer" });
    expect(error).not.toHaveProperty("cause");
    expect(`${(error as Error).stack}`).not.toContain("canary7f3a");
  });

  it("signed bytes that aren't UTF-8 are an error too", () => {
    const body = new Uint8Array([0x7b, 0xff, 0x7d]);
    const signature = createHmac("sha256", SECRET).update(`${T}.`).update(body).digest("hex");
    expect(thrown(() => read(`t=${T},v1=${signature}`, { body }))).toMatchObject({ code: "bad-answer" });
  });
});
