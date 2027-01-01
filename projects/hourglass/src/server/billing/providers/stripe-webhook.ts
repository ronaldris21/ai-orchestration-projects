import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { ProviderError, type WebhookEvent } from "../provider";

const HEADER = "stripe-signature";
const TOLERANCE_SECONDS = 300;

/** The header is `t=<seconds>,v1=<hex>,v1=<hex>,v0=…`. Only `t` and `v1` are signed or count. */
function readHeader(header: string): { t: string; signatures: Buffer[] } | null {
  const entries = header.split(",").flatMap((entry) => {
    const at = entry.indexOf("=");
    return at < 0 ? [] : [{ name: entry.slice(0, at).trim(), value: entry.slice(at + 1).trim() }];
  });
  const valuesOf = (name: string) => entries.filter((e) => e.name === name).map((e) => e.value);
  const [t, ...more] = valuesOf("t");
  if (t === undefined || more.length > 0 || !/^\d{1,12}$/.test(t)) return null;
  // 64 hex digits are 32 bytes, which is what timingSafeEqual needs.
  return { t, signatures: valuesOf("v1").filter((v) => /^[0-9a-f]{64}$/.test(v)).map((v) => Buffer.from(v, "hex")) };
}

/** Several `v1` are normal: while a secret is being changed, Stripe signs with the old one and the new one. */
function isSigned(body: Uint8Array, headers: Headers, now: Date, secret: string): boolean {
  const header = readHeader(headers.get(HEADER) ?? "");
  if (!header) return false;
  const expected = createHmac("sha256", secret).update(`${header.t}.`).update(body).digest();
  const age = Math.floor(now.getTime() / 1000) - Number(header.t);
  return header.signatures.some((s) => timingSafeEqual(s, expected)) && Math.abs(age) <= TOLERANCE_SECONDS;
}

const EVENT = z.object({
  id: z.string().max(255).regex(/^evt_\w+$/),
  object: z.literal("event"),
  type: z.string().max(100).regex(/^[a-z0-9_.]+$/),
  created: z.int().nonnegative(),
  livemode: z.boolean(),
});
const SUBSCRIPTION_TYPE = /^customer\.subscription\.(created|updated|deleted|paused|resumed)$/;
// Asked only of these types: other events carry objects without an id, such as a balance.
const ABOUT_A_SUBSCRIPTION = z.object({ data: z.object({ object: z.object({ object: z.literal("subscription"), id: z.string().max(255).regex(/^sub_[A-Za-z0-9]+$/) }) }) });

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new ProviderError("bad-answer");
  return result.data;
}

function json(body: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
  } catch {
    throw new ProviderError("bad-answer");
  }
}

/** null: not signed by Stripe, too old, or from the other mode. Signed, but not the shape we know: a ProviderError. */
export function readStripeWebhook(body: Uint8Array, headers: Headers, now: Date, o: { webhookSecret: string; live: boolean }): WebhookEvent | null {
  if (!isSigned(body, headers, now, o.webhookSecret)) return null;
  const content = json(body);
  const event = parse(EVENT, content);
  if (event.livemode !== o.live) return null;
  const subscriptionId = SUBSCRIPTION_TYPE.test(event.type) ? parse(ABOUT_A_SUBSCRIPTION, content).data.object.id : null;
  return { eventId: event.id, type: event.type, occurredAt: new Date(event.created * 1000), subscriptionId };
}
