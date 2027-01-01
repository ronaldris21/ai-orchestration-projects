import type { Catalog } from "@/lib/billing/types";

// PLACEHOLDERS: plans, prices and the date are the owner's decision (CLK-466).
// The prices are only for showing before a purchase. After it, the provider's own amount counts.

/** What a plan of this product gives. */
export type Gives = { maxMembers: number | null };

export const CATALOG: Catalog<Gives> = {
  plans: [
    { key: "free", name: "Free", text: "For one or two people.", gives: { maxMembers: 2 }, prices: [], trialDays: 0 },
    {
      key: "team",
      name: "Team",
      text: "For a team of any size, per person.",
      gives: { maxMembers: null },
      prices: [
        { key: "team_monthly", interval: "month", amountMinor: 500, currency: "USD" },
        { key: "team_yearly", interval: "year", amountMinor: 5000, currency: "USD" },
      ],
      trialDays: 14,
    },
    { key: "early", name: "Early customer", text: "Everything, for good.", gives: { maxMembers: null }, prices: [], trialDays: 0 },
  ],
  free: "free",
  legacy: "early",
  // Nobody is asked to choose a plan while this is null. Once set it may move later, never earlier.
  legacyBefore: null,
};
