import { describe, expect, it } from "vitest";
import { catalogProblems, planState } from "@/lib/billing/plan";
import { CATALOG } from "./billing";
import { HERO, META } from "./landing";

describe("the plans of this product", () => {
  it("fit together", () => {
    expect(catalogProblems(CATALOG)).toEqual([]);
  });

  // "Worst to best" decides which of two plans an early customer with a subscription gets, so nothing may come after it.
  it("has no plan that is better than the early customers'", () => {
    expect(CATALOG.plans.at(-1)?.key).toBe("early");
    expect(CATALOG.legacy).toBe("early");
  });

  // Selling starts by setting this date once (CLK-466). After that it may move later, never earlier: a workspace
  // created before it was promised everything for good. Change this line only together with that ticket.
  it("has no start date yet", () => {
    expect(CATALOG.legacyBefore).toBeNull();
  });

  it.each(["2026-12-05T00:00:00Z", "2099-01-01T00:00:00Z"])("every workspace is on Early customer, without a limit: created %s", (createdAt) => {
    const state = planState(CATALOG, { createdAt: new Date(createdAt), subscriptions: [] }, new Date("2099-06-01T00:00:00Z"));
    expect(state).toMatchObject({ source: "legacy", plan: { name: "Early customer", gives: { maxMembers: null }, prices: [] }, notice: null });
  });
});

/** The public page may not go on promising a free product once new workspaces have to choose a plan. */
const oldPromise = (legacyBefore: string | null, words: string[]) => (legacyBefore === null ? [] : words.filter((w) => /free to use/i.test(w)));

describe("the public page", () => {
  it("doesn't promise what the plans no longer give", () => {
    expect(oldPromise(CATALOG.legacyBefore, [HERO.note, META.description])).toEqual([]);
  });

  it("would fail if selling started today with the old words", () => {
    expect(oldPromise("2031-01-01T00:00:00Z", ["Free to use, no card needed.", "Acme is free to use.", "Free for up to 2 people."])).toHaveLength(2);
  });
});
