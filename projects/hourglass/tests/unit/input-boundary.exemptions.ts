/**
 * The only two lists that silence tests/unit/input-boundary.test.ts (CLK-49). Keys are the ones the failure prints.
 * An entry whose problem is gone fails the test, so neither list outlives its reason.
 */

/** Permanent exemptions, each with why no schema is needed. */
export const EXEMPT: Record<string, string> = {
  "src/proxy.ts:proxy(request)":
    "takes no input of its own: it compares the Host header with an allow-list and checks that a session cookie exists, and stores or parses nothing",
};

/** Temporary: violations in files another open ticket is rewriting. That ticket fixes the schema and deletes the line. */
export const TODO: Record<string, { tickets: string; why: string }> = {
  "src/server/reports.ts:rangeInput.from": {
    tickets: "CLK-21, CLK-22, CLK-19 (whichever lands first after CLK-49)",
    why: "isCivilDate refuses anything but YYYY-MM-DD, but the string has no .max; use line(10).refine(...) from @/lib/input",
  },
  "src/server/reports.ts:rangeInput.to": {
    tickets: "CLK-21, CLK-22, CLK-19 (whichever lands first after CLK-49)",
    why: "same as rangeInput.from",
  },
};
