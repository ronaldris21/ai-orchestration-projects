// How many people a run of the e2e suite may sign up. The deploy's release gate runs the suite against the standard
// sign-up limits (src/server/rate-limit.ts), so a run that signs up too many is refused there and stops a release.

/** One per test of signing up itself (auth, invite, early-form-post twice). Everyone else is seeded: tests/e2e/helpers.ts. */
export const SIGNUP_BUDGET = 4;

export function signUpBudget(made: number): { over: boolean; line: string } {
  const over = made > SIGNUP_BUDGET;
  const note = over ? `: over, so the run fails (a test that needs a person, not a sign-up, uses addPerson or signInNewPerson)` : "";
  return { over, line: `e2e: ${made} sign-up${made === 1 ? "" : "s"} this run, budget ${SIGNUP_BUDGET}${note}` };
}
