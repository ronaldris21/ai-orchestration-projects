import { describe, expect, it } from "vitest";
import { SIGNUP_LIMITS } from "../../src/server/rate-limit";
import { SIGNUP_BUDGET, signUpBudget } from "./signup-budget";

describe("the e2e run's sign-up budget", () => {
  it("passes a run within the budget and says what it made", () => {
    expect(signUpBudget(SIGNUP_BUDGET)).toEqual({ over: false, line: `e2e: ${SIGNUP_BUDGET} sign-ups this run, budget ${SIGNUP_BUDGET}` });
    expect(signUpBudget(1).line).toBe(`e2e: 1 sign-up this run, budget ${SIGNUP_BUDGET}`);
    expect(signUpBudget(0).over).toBe(false);
  });

  it("fails a run over the budget and says what to use instead", () => {
    const { over, line } = signUpBudget(SIGNUP_BUDGET + 1);
    expect(over).toBe(true);
    expect(line).toContain(`${SIGNUP_BUDGET + 1} sign-ups this run, budget ${SIGNUP_BUDGET}: over`);
    expect(line).toContain("addPerson");
  });

  // The release gate runs the same suite against the standard limits, and every test address is at one domain.
  it("is below what the standard limit allows one email domain in a window", () => {
    expect(SIGNUP_BUDGET).toBeLessThan(SIGNUP_LIMITS.standard.perDomain.max);
  });
});
