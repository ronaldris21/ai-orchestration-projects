import "server-only";
import type { Subscription } from "@/lib/billing/types";

/** What the provider says about a subscription. `reference` is the checkout's id that we gave it. */
export type ProviderSubscription = Omit<Subscription, "provider" | "priceKey" | "pastDueSince"> & { priceId: string | null; reference: string | null };

export type CheckoutInput = {
  reference: string;
  priceId: string;
  seats: number;
  trialDays: number;
  email: string;
  expiresAt: Date;
  successUrl: string;
  cancelUrl: string;
};

export type WebhookEvent = { eventId: string; type: string; occurredAt: Date | null; subscriptionId: string | null };

/** `subscriptionId` is null while the provider has not made it yet. */
export type ClosedCheckout = { state: "closed" } | { state: "paid"; subscriptionId: string | null };

/** One payment provider. A call that fails throws a ProviderError. */
export type Provider = {
  id: string;
  sellerOfRecord: "us" | "provider";
  /** The price we sell now. */
  priceId(key: string): string | null;
  /** Old prices too. */
  priceKey(id: string): string | null;
  startCheckout(i: CheckoutInput): Promise<{ checkoutId: string; url: string }>;
  /** Afterwards nobody can pay on its page, or somebody has. Asking again gives the same answer. */
  closeCheckout(checkoutId: string): Promise<ClosedCheckout>;
  openPortal(i: { customerId: string; subscriptionId: string; returnUrl: string }): Promise<{ url: string }>;
  /** null: the provider says it doesn't exist. */
  getSubscription(id: string): Promise<ProviderSubscription | null>;
  /** All but canceled ones. */
  listSubscriptions(cursor: string | null): Promise<{ rows: ProviderSubscription[]; next: string | null }>;
  /** Sets the absolute number. `not_now`: try again later. */
  setSeats(id: string, seats: number, charge: "now" | "next_invoice"): Promise<"done" | "not_now">;
  stopRenewal(id: string): Promise<"done" | "not_now">;
  /** null: not signed by the provider, or too old. */
  readWebhook(body: Uint8Array, headers: Headers, now: Date): WebhookEvent | null;
};

const HTTP_STATUSES = [400, 401, 402, 403, 404, 409, 424, 429, 500, 502, 503, 504] as const;

/**
 * Everything that can go wrong, in our words.
 * - `timeout`, `network`: no answer. It may have been done all the same.
 * - `http-…`: refused, by the status of the answer. `http-409` and `http-429` are "busy, later".
 * - `bad-answer`: an answer or a signed event without the documented shape.
 * - `wrong-mode`: test data where money is real, or the other way round.
 * - `bad-id`: an id that doesn't look like one, so nothing was asked.
 */
export type ProviderErrorCode = "timeout" | "network" | "bad-answer" | "wrong-mode" | "bad-id" | `http-${(typeof HTTP_STATUSES)[number]}` | "http-other";

export function httpCode(status: number): ProviderErrorCode {
  const known = HTTP_STATUSES.find((s) => s === status);
  return known ? `http-${known}` : "http-other";
}

/** `code` is ours, never the provider's words: they can hold an address or a key. So there is no `cause` either. */
export class ProviderError extends Error {
  constructor(readonly code: ProviderErrorCode) {
    super(`The payment provider failed: ${code}`);
    this.name = "ProviderError";
  }
}
