import { maskSecrets } from "../lib/env";

export type StepResult = { ok: true; command: string; [key: string]: unknown } | { ok: false; command?: string; error: string; [key: string]: unknown };
export type Output = StepResult | { ok: boolean; steps: StepResult[] };

export function fail(error: string, command?: string, extra: Record<string, unknown> = {}): StepResult {
  return command === undefined ? { ok: false, error, ...extra } : { ok: false, command, error, ...extra };
}

/** One step prints its result; a chain prints every step it ran and stops at the first failure. */
export function combine(results: StepResult[]): Output {
  if (results.length === 1) return results[0];
  return { ok: results.every((r) => r.ok), steps: results };
}

/** One line of JSON with every known secret masked. `secrets` adds values only this run knows, such as the persona password. */
export function toJson(output: Output, secrets: readonly string[] = []): string {
  let text = maskSecrets(JSON.stringify(output));
  for (const s of secrets) if (s) text = text.split(s).join("***");
  return text;
}
