import "server-only";
import { and, desc, eq, gt, gte, sql } from "drizzle-orm";
import { billingCheckouts } from "@/db/schema/billing";
import { isLive } from "@/lib/billing/plan";
import { ownPath } from "@/lib/own-path";
import { ProviderError, type ProviderErrorCode } from "./provider";
import { subscriptionsOf } from "./store";
import type { BillingDeps } from "./sync";

// Where a purchase starts, and the way into the provider's portal. Both send somebody to another page.

const MINUTE = 60_000;
/** How long a purchase stays open, and how much of that must be left to hand out its page again. */
const OPEN_MS = 60 * MINUTE;
const LEFT_MS = 10 * MINUTE;

/** `origin` is the app's own, and `returnPath` a path of it: the page the provider brings somebody back to. */
type Return = { workspaceId: string; origin: string; returnPath: string };
export type Purchase = Return & { email: string; priceKey: string; seats: number; trialDays: number };
export type StartResult = { ok: true; url: string } | { ok: false; code: "already_subscribed" | "provider_failed" };
export type PortalResult = { ok: true; url: string } | { ok: false; code: "no_subscription" | "provider_failed" };

type Checkout = { id: string; expiresAt: Date };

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

function failed(d: BillingDeps, step: "checkout" | "portal", workspaceId: string, code: ProviderErrorCode) {
  d.log({ evt: "billing_failed", step, provider: d.provider.id, workspaceId, code });
}

/**
 * The checkout to ask the provider about, one at a time for a workspace, so that two clicks find one. null: there is a
 * subscription already. One from before the newest ended subscription isn't handed out again: it may be the one that was
 * paid. A first payment that is still pending keeps its page, so that there is no second one to pay.
 */
async function openCheckout(d: BillingDeps, i: Purchase): Promise<{ checkout: Checkout; reused: boolean } | null> {
  return d.db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${i.workspaceId}::text, 0))`);
    const subscriptions = await subscriptionsOf(tx, i.workspaceId);
    if (subscriptions.some(isLive)) return null;
    const now = d.now().getTime();
    const ended = subscriptions.filter((s) => s.status === "canceled");
    const newest = new Date(Math.max(0, ...ended.map((s) => s.createdAt.getTime())));
    const c = billingCheckouts;
    const wanted = { workspaceId: i.workspaceId, provider: d.provider.id, priceKey: i.priceKey, seats: i.seats, trialDays: i.trialDays };
    const columns = { id: c.id, expiresAt: c.expiresAt };
    const [open] = await tx
      .select(columns)
      .from(c)
      .where(
        and(
          eq(c.workspaceId, wanted.workspaceId), eq(c.provider, wanted.provider), eq(c.priceKey, wanted.priceKey), eq(c.seats, wanted.seats),
          eq(c.trialDays, wanted.trialDays), gte(c.expiresAt, new Date(now + LEFT_MS)), gt(c.createdAt, newest),
        ),
      )
      .orderBy(desc(c.createdAt))
      .limit(1);
    if (open) return { checkout: open, reused: true };
    const [made] = await tx.insert(c).values({ ...wanted, createdAt: new Date(now), expiresAt: new Date(now + OPEN_MS) }).returning(columns);
    if (!made) throw new Error("the checkout was not stored");
    return { checkout: made, reused: false };
  });
}

/**
 * The provider's page for a checkout. One whose request failed is closed and never deleted: another request with the same
 * reference may still be on its way, or may have arrived after all, and what is paid there has to find its workspace.
 */
async function askForPage(d: BillingDeps, i: Purchase, back: URL, checkout: Checkout): Promise<{ url: string } | { code: ProviderErrorCode }> {
  const thisOne = eq(billingCheckouts.id, checkout.id);
  const paidBack = new URL(back);
  paidBack.search += back.search ? "&from=checkout" : "?from=checkout";
  try {
    const priceId = d.provider.priceId(i.priceKey);
    if (priceId === null) throw new ProviderError("bad-id");
    const page = await d.provider.startCheckout({
      reference: checkout.id, priceId, seats: i.seats, trialDays: i.trialDays, email: i.email, expiresAt: checkout.expiresAt,
      successUrl: paidBack.href, cancelUrl: back.href,
    });
    const url = safeAddress(page.url, i.origin);
    await d.db.update(billingCheckouts).set({ externalId: page.checkoutId }).where(thisOne);
    return { url };
  } catch (e) {
    if (!(e instanceof ProviderError)) throw e;
    await d.db.update(billingCheckouts).set({ expiresAt: d.now() }).where(thisOne);
    failed(d, "checkout", i.workspaceId, e.code);
    return { code: e.code };
  }
}

export async function beginCheckout(d: BillingDeps, i: Purchase): Promise<StartResult> {
  const back = backTo(i);
  for (let again = false; ; again = true) {
    const open = await openCheckout(d, i);
    if (!open) return { ok: false, code: "already_subscribed" };
    const answer = await askForPage(d, i, back, open.checkout);
    if ("url" in answer) return { ok: true, url: answer.url };
    // A provider keeps what it was first told under a reference. When an input changed since (the owner's address), it
    // refuses the old one, and one new checkout gets through.
    if (again || !open.reused || answer.code !== "http-400") return { ok: false, code: "provider_failed" };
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
