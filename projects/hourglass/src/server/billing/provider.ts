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

/** One payment provider. A call that fails throws a ProviderError. */
export type Provider = {
  id: string;
  sellerOfRecord: "us" | "provider";
  /** The price we sell now. */
  priceId(key: string): string | null;
  /** Old prices too. */
  priceKey(id: string): string | null;
  startCheckout(i: CheckoutInput): Promise<{ checkoutId: string; url: string }>;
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

/** `code` is ours, never the provider's words: they can hold an address or a key. */
export class ProviderError extends Error {
  constructor(readonly code: string) {
    super(`The payment provider failed: ${code}`);
    this.name = "ProviderError";
  }
}
