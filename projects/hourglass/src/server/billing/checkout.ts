import "server-only";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { billingCheckouts, billingOpenCheckouts } from "@/db/schema/billing";
import { isLive } from "@/lib/billing/plan";
import { ownPath } from "@/lib/own-path";
import { ProviderError, type ProviderErrorCode } from "./provider";
import { type BillingDb, subscriptionsOf } from "./store";
import { type BillingDeps, syncSubscription } from "./sync";

// Where a purchase starts, and the way into the provider's portal. Both send somebody to another page.

const MINUTE = 60_000;
/** How long a purchase stays open, and how much of that must be left to hand out its page again. */
const OPEN_MS = 60 * MINUTE;
const LEFT_MS = 10 * MINUTE;
/** A checkout the provider doesn't know blocks the next one for this long after its hour. A wrong key says the same. */
const UNKNOWN_MS = 24 * 60 * MINUTE;

/** `origin` is the app's own, and `returnPath` a path of it: the page the provider brings somebody back to. */
type Return = { workspaceId: string; origin: string; returnPath: string };
export type Purchase = Return & { email: string; priceKey: string; seats: number; trialDays: number };
/**
 * `confirming`: paid, and not in our copy yet. `replaced`: another press wanted something else meanwhile, and its page is
 * the one that works.
 */
export type StartResult = { ok: true; url: string } | { ok: false; code: "already_subscribed" | "confirming" | "replaced" | "provider_failed" };
export type PortalResult = { ok: true; url: string } | { ok: false; code: "no_subscription" | "provider_failed" };

type Checkout = Pick<typeof billingCheckouts.$inferSelect, "id" | "provider" | "externalId" | "expiresAt">;

/** Somebody is about to be sent there: only over https, or on our own origin, with no name in it. As it was read. */
function safeAddress(url: string, origin: string): string {
  const to = URL.canParse(url) ? new URL(url) : null;
  const ours = to?.protocol === "http:" && to.origin === new URL(origin).origin;
  if (!to || to.username || to.password || (to.protocol !== "https:" && !ours)) throw new ProviderError("bad-answer");
  return to.href;
}

/** The page to come back to, on our own origin. Anything that could lead elsewhere is a caller's mistake and throws. */
function backTo(i: Return): URL {
  const path = ownPath(i.returnPath);
  const back = path === null ? null : new URL(path, i.origin);
  if (back?.origin !== new URL(i.origin).origin) throw new Error("returnPath is not a path of this app");
  return back;
}

function failed(d: BillingDeps, step: "checkout" | "close-checkout" | "portal", workspaceId: string, code: ProviderErrorCode) {
  d.log({ evt: "billing_failed", step, provider: d.provider.id, workspaceId, code });
}

// A workspace has at most one open checkout: one that can still be paid, or was paid and isn't in our copy yet. It has a
// row in billing_open_checkouts. No transaction stays open while the provider is asked, so each step takes the
// workspace's lock for itself, and finds in the rows what the others did meanwhile.

/** One step at a time for a workspace. */
async function locked<T>(d: BillingDeps, workspaceId: string, step: (tx: BillingDb) => Promise<T>): Promise<T> {
  return d.db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${workspaceId}::text, 0))`);
    return step(tx);
  });
}

const o = billingOpenCheckouts;
const c = billingCheckouts;

/** The row in billing_checkouts stays: what is paid after all has to find its workspace. */
async function closeRow(tx: BillingDb, checkoutId: string): Promise<void> {
  await tx.delete(o).where(eq(o.checkoutId, checkoutId));
}

/** Nobody ever got the address of a page without an external id, so nobody can pay there. */
async function closeUnlessHandedOut(tx: BillingDb, checkoutId: string): Promise<void> {
  const neverHandedOut = tx.select({ id: c.id }).from(c).where(and(eq(c.id, checkoutId), isNull(c.externalId)));
  await tx.delete(o).where(inArray(o.checkoutId, neverHandedOut));
}

type Next = { to: "stop" } | { to: "ask"; checkout: Checkout; reused: boolean } | { to: "close"; checkout: Checkout };

/**
 * What a press has to do now. An open checkout is used again for the same purchase while enough of its hour is left. Not
 * one from before the newest subscription that ended: it may be the one that was paid. Nor `refused`, which the provider
 * didn't take with what we know now.
 */
async function nextStep(d: BillingDeps, i: Purchase, refused: string | null): Promise<Next> {
  return locked(d, i.workspaceId, async (tx) => {
    const subscriptions = await subscriptionsOf(tx, i.workspaceId);
    if (subscriptions.some(isLive)) return { to: "stop" };
    const now = d.now().getTime();
    const [found] = await tx.select({ checkout: c }).from(o).innerJoin(c, eq(c.id, o.checkoutId)).where(eq(o.workspaceId, i.workspaceId));
    const wanted = { workspaceId: i.workspaceId, provider: d.provider.id, priceKey: i.priceKey, seats: i.seats, trialDays: i.trialDays };
    if (found) {
      const { checkout } = found;
      const same = checkout.provider === wanted.provider && checkout.priceKey === wanted.priceKey && checkout.seats === wanted.seats && checkout.trialDays === wanted.trialDays;
      const endedSince = subscriptions.some((s) => s.status === "canceled" && s.createdAt >= checkout.createdAt);
      const timeLeft = checkout.expiresAt.getTime() - now >= LEFT_MS;
      if (same && timeLeft && !endedSince && checkout.id !== refused) return { to: "ask", checkout, reused: true };
      if (checkout.externalId !== null) return { to: "close", checkout };
      await closeRow(tx, checkout.id);
    }
    const [made] = await tx.insert(c).values({ ...wanted, createdAt: new Date(now), expiresAt: new Date(now + OPEN_MS) }).returning();
    if (!made) throw new Error("the checkout was not stored");
    await tx.insert(o).values({ workspaceId: i.workspaceId, checkoutId: made.id });
    return { to: "ask", checkout: made, reused: false };
  });
}

/** Our words for what a call to the provider failed with. Anything else is a bug and goes on. */
async function codeOf<T>(call: Promise<T>): Promise<{ answer: T } | { code: ProviderErrorCode }> {
  try {
    return { answer: await call };
  } catch (e) {
    if (!(e instanceof ProviderError)) throw e;
    return { code: e.code };
  }
}

/** Paid: our copy gets it now, without waiting for the event. The checkout stays open until the payment is settled. */
async function settlePaid(d: BillingDeps, workspaceId: string, checkout: Checkout, subscriptionId: string | null): Promise<"confirming" | null> {
  if (subscriptionId === null) return "confirming";
  const synced = await codeOf(syncSubscription(d, subscriptionId));
  if ("code" in synced) failed(d, "close-checkout", workspaceId, synced.code);
  return locked(d, workspaceId, async (tx) => {
    const copy = (await subscriptionsOf(tx, workspaceId)).find((s) => s.provider === d.provider.id && s.externalId === subscriptionId);
    // `incomplete`: its first payment can still go through.
    if (!copy || copy.status === "incomplete") return "confirming";
    await closeRow(tx, checkout.id);
    return null;
  });
}

/** Ends the page somebody has, before there is another. null: done, look again. Otherwise there is no new page. */
async function closeHandedOut(d: BillingDeps, workspaceId: string, checkout: Checkout): Promise<"confirming" | "provider_failed" | null> {
  // Another provider can't be asked here, and this one doesn't know it.
  const known = checkout.externalId !== null && checkout.provider === d.provider.id;
  const closed = known ? await codeOf(d.provider.closeCheckout(checkout.externalId!)) : { code: "http-404" as const };
  if ("code" in closed) {
    const givenUp = closed.code === "http-404" && d.now().getTime() >= checkout.expiresAt.getTime() + UNKNOWN_MS;
    if (!givenUp) {
      failed(d, "close-checkout", workspaceId, closed.code);
      return "provider_failed";
    }
    d.log({ evt: "billing_gave_up", step: "close-checkout", provider: checkout.provider, workspaceId, code: closed.code });
  } else if (closed.answer.state === "paid") {
    return settlePaid(d, workspaceId, checkout, closed.answer.subscriptionId);
  }
  await locked(d, workspaceId, (tx) => closeRow(tx, checkout.id));
  return null;
}

/** The provider's page for a checkout, and its address as it was read. */
async function askForPage(d: BillingDeps, i: Purchase, back: URL, checkout: Checkout): Promise<{ checkoutId: string; url: string }> {
  const paidBack = new URL(back);
  paidBack.search += back.search ? "&from=checkout" : "?from=checkout";
  const priceId = d.provider.priceId(i.priceKey);
  if (priceId === null) throw new ProviderError("bad-id");
  const page = await d.provider.startCheckout({
    reference: checkout.id, priceId, seats: i.seats, trialDays: i.trialDays, email: i.email, expiresAt: checkout.expiresAt,
    successUrl: paidBack.href, cancelUrl: back.href,
  });
  return { checkoutId: page.checkoutId, url: safeAddress(page.url, i.origin) };
}

/** False when another press closed the checkout meanwhile. Only after true may somebody get the address. */
async function keepPage(d: BillingDeps, workspaceId: string, checkout: Checkout, externalId: string): Promise<boolean> {
  return locked(d, workspaceId, async (tx) => {
    const [open] = await tx.select({ id: o.checkoutId }).from(o).where(eq(o.checkoutId, checkout.id));
    if (open) await tx.update(c).set({ externalId }).where(eq(c.id, checkout.id));
    return open !== undefined;
  });
}

/**
 * The address of the one page on which this workspace can pay. An earlier page for something else is closed first, and if
 * that can't be done there is no new one: not being able to buy for a moment is better than paying twice.
 */
export async function beginCheckout(d: BillingDeps, i: Purchase): Promise<StartResult> {
  const back = backTo(i);
  for (let refused: string | null = null; ; ) {
    const next = await nextStep(d, i, refused);
    if (next.to === "stop") return { ok: false, code: "already_subscribed" };
    const { checkout } = next;
    if (next.to === "close") {
      const code = await closeHandedOut(d, i.workspaceId, checkout);
      if (code) return { ok: false, code };
      continue;
    }
    const page = await codeOf(askForPage(d, i, back, checkout));
    if ("answer" in page) {
      if (await keepPage(d, i.workspaceId, checkout, page.answer.checkoutId)) return { ok: true, url: page.answer.url };
      const closed = await codeOf(d.provider.closeCheckout(page.answer.checkoutId));
      if ("code" in closed) failed(d, "close-checkout", i.workspaceId, closed.code);
      return { ok: false, code: "replaced" };
    }
    failed(d, "checkout", i.workspaceId, page.code);
    // 409: another press is being answered with this reference right now.
    if (page.code !== "http-409") await locked(d, i.workspaceId, (tx) => closeUnlessHandedOut(tx, checkout.id));
    // A provider keeps what it was first told under a reference. When an input changed since (the owner's address), it
    // refuses the old one, and one new checkout gets through.
    if (refused !== null || !next.reused || page.code !== "http-400") return { ok: false, code: "provider_failed" };
    refused = checkout.id;
  }
}

/** The portal of the workspace's own customer: for a subscription that can still be charged, else the newest. */
export async function beginPortal(d: BillingDeps, i: Return): Promise<PortalResult> {
  const returnUrl = backTo(i).href;
  const mine = (await subscriptionsOf(d.db, i.workspaceId)).filter((s) => s.provider === d.provider.id);
  const [subscription] = mine.sort((a, b) => Number(isLive(b)) - Number(isLive(a)) || b.createdAt.getTime() - a.createdAt.getTime());
  if (!subscription) return { ok: false, code: "no_subscription" };
  const { customerId, externalId: subscriptionId } = subscription;
  try {
    const { url } = await d.provider.openPortal({ customerId, subscriptionId, returnUrl });
    return { ok: true, url: safeAddress(url, i.origin) };
  } catch (e) {
    if (!(e instanceof ProviderError)) throw e;
    failed(d, "portal", i.workspaceId, e.code);
    return { ok: false, code: "provider_failed" };
  }
}
