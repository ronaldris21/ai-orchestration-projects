// CLK-49: the standard garbage a server action must survive, and the assertion that it does.
import { expect } from "vitest";

export const GARBAGE = {
  "31 February": "2026-02-31",
  "31 February (instant)": "2026-02-31T09:00:00Z",
  "month 13": "2026-13-01",
  "month 13 (instant)": "2026-13-01T09:00:00Z",
  "year 1900": "1900-01-01",
  "year 1900 (instant)": "1900-01-01T09:00:00Z",
  "year 2200": "2200-01-01",
  "year 2200 (instant)": "2200-01-01T09:00:00Z",
  empty: "",
  "1 MB string": "x".repeat(1024 * 1024),
  "wrong type (number)": 42,
  "wrong type (object)": { toString: null },
  "NUL byte": "a\u0000b",
  "control characters": "a\u0001\u001b\u009fb",
} as const;

export type GarbageCase = keyof typeof GARBAGE;

const CASES = Object.keys(GARBAGE) as GarbageCase[];

/** The dates: ordinary text in a name or a description, so those fields leave them out. */
export const DATE_CASES = CASES.filter((c) => /February|month|year/.test(c));

/** What a call answered: its typed code, "ok" when it accepted the input, "nothing" for a void action. */
function answerOf(result: unknown): string {
  if (result === undefined) return "nothing";
  const r = result as { ok?: unknown; code?: unknown; error?: unknown };
  if (r.ok === true || r.ok === "ok") return "ok";
  if (typeof r.code === "string") return r.code;
  // Catalog results carry the code in `error`; form states and pickers carry only a message there.
  if (typeof r.error !== "string") return "ok";
  return /^(invalid|not_found|forbidden|duplicate|conflict|in_use)$/.test(r.error) ? r.error : "invalid";
}

/**
 * Calls `action` with every garbage value (less `except`) and expects a typed refusal each time, never a throw (which the
 * browser would get as a 500). `answers` is what counts as a refusal: "invalid" for a value, "not_found" for an id.
 */
export async function expectNoServerError(
  action: (garbage: never) => unknown,
  { answers = ["invalid"], except = [] }: { answers?: string[]; except?: readonly GarbageCase[] } = {},
): Promise<void> {
  const failures: string[] = [];
  for (const label of CASES.filter((c) => !except.includes(c))) {
    try {
      const result = await action(GARBAGE[label] as never);
      const answer = answerOf(result);
      if (!answers.includes(answer)) failures.push(`${label}: answered "${answer}"`);
    } catch (e) {
      const cause = (e as { cause?: { code?: string } }).cause;
      failures.push(`${label}: threw ${cause?.code ? `pgCode ${cause.code}` : String((e as Error).message ?? e).slice(0, 80)}`);
    }
  }
  expect(failures).toEqual([]);
}
