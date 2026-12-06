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

const MIN_SECRET = 4;

function escapeRegExp(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Masks postgres URL passwords, known env secrets, and `secrets` (values only this run knows) in one string. A value
 * shorter than 4 characters is masked only where an aria snapshot prints a field value (`: <value>` at a line end),
 * so a 2-character PIN is hidden without mangling every other "ab" in the output.
 */
export function redactText(text: string, secrets: readonly string[]): string {
  let out = maskSecrets(text);
  for (const s of secrets) {
    if (s.length >= MIN_SECRET) out = out.split(s).join("***");
    else if (s.length > 0) out = out.replace(new RegExp(`: ${escapeRegExp(s)}$`, "gm"), ": ***");
  }
  return out;
}

function redact(value: unknown, secrets: readonly string[]): unknown {
  if (typeof value === "string") return redactText(value, secrets);
  if (Array.isArray(value)) return value.map((v) => redact(v, secrets));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redact(v, secrets)]));
  return value;
}

/** One line of JSON. Every string value is redacted before serializing, so masking can never break the JSON. */
export function toJson(output: Output, secrets: readonly string[] = []): string {
  return JSON.stringify(redact(output, secrets));
}
