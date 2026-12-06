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

const HTML_ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/**
 * The forms a secret takes on its way out: raw, URL-encoded (path and query, `%20` or `+` for spaces), HTML-escaped
 * and JSON-escaped. A value is scrubbed in each of them.
 */
export function secretForms(s: string): string[] {
  const html = s.replace(/[&<>"']/g, (c) => HTML_ENTITIES[c]);
  const forms = [s, encodeURIComponent(s), new URLSearchParams({ v: s }).toString().slice(2), encodeURI(s), html, html.replace(/&#39;/g, "&#x27;"), JSON.stringify(s).slice(1, -1)];
  return [...new Set(forms)].sort((a, b) => b.length - a.length);
}

/**
 * Masks postgres URL passwords, known env secrets, and `secrets` (values only this run knows) in one string, in every
 * form `secretForms` lists. A value shorter than 4 characters is masked only where an aria snapshot prints a field
 * value (`: <value>` at a line end), so a 2-character PIN is hidden without mangling every other "ab" in the output.
 */
export function redactText(text: string, secrets: readonly string[]): string {
  let out = maskSecrets(text);
  for (const s of [...new Set(secrets)].sort((a, b) => b.length - a.length)) {
    if (s.length >= MIN_SECRET) for (const form of secretForms(s)) out = out.split(form).join("***");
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
