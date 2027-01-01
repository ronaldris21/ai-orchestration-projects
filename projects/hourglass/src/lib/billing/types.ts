export const STATUSES = ["incomplete", "trialing", "active", "past_due", "paused", "unpaid", "canceled"] as const;
export type Status = (typeof STATUSES)[number];
export type Interval = "month" | "year";

export type Price = { key: string; interval: Interval; amountMinor: number; currency: string };
/** `gives` is the product's own type: what somebody on this plan may do. */
export type Plan<E> = { key: string; name: string; text: string; gives: E; prices: readonly Price[]; trialDays: number };
export type Catalog<E> = {
  /** Worst to best. The last one that has prices is what an unknown price gives. */
  plans: readonly Plan<E>[];
  free: string;
  legacy: string;
  /** Workspaces created before this instant are on `legacy` for good. null: all of them. */
  legacyBefore: string | null;
};

/** Our copy of what the provider says. */
export type Subscription = {
  provider: string;
  externalId: string;
  customerId: string;
  /** null: a price that isn't in our list. */
  priceKey: string | null;
  status: Status;
  seats: number;
  unitAmountMinor: number | null;
  currency: string | null;
  interval: Interval | null;
  trialEnd: Date | null;
  periodEnd: Date | null;
  cancelAt: Date | null;
  /** When the provider says it ended, which can be before the period's end. */
  endedAt: Date | null;
  pastDueSince: Date | null;
  createdAt: Date;
};
