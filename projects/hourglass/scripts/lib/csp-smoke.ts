// What the deploy smoke asserts about the script CSP (CLK-168): the mode the commit declares for the environment is
// the mode the real /login response sends. Pure, so tests/smoke/csp.spec.ts and its unit test share it.
import { type CspMode, CSP_REPORT_PATH, parseCsp } from "../../src/lib/csp";

/** headers from Playwright's response.headersArray(), so repeated names stay separate entries. */
export type CspResponse = { headers: ReadonlyArray<{ name: string; value: string }>; html: string };

const ENFORCED = "content-security-policy";
const REPORT_ONLY = "content-security-policy-report-only";
const CLK84_POLICY = "frame-ancestors 'none'";
const NONCE_SOURCE = /^'nonce-(.+)'$/;
const MIN_SCRIPTS = 2;

const valuesOf = (r: CspResponse, name: string) => r.headers.filter((h) => h.name.toLowerCase() === name).map((h) => h.value);

/** The one value of header `name`, or the problem that it isn't exactly one. */
function single(r: CspResponse, name: string, problems: string[]): string | null {
  const values = valuesOf(r, name);
  if (values.length !== 1) problems.push(`expected exactly one ${name} header, got ${values.length}`);
  return values.length === 1 ? (values[0] ?? null) : null;
}

function scriptProblems(policy: Map<string, string[]>, header: string): { nonce: string | null; problems: string[] } {
  const problems: string[] = [];
  const scriptSrc = policy.get("script-src") ?? [];
  const nonce = scriptSrc.map((s) => NONCE_SOURCE.exec(s)?.[1]).find(Boolean) ?? null;
  if (!nonce) problems.push(`${header}: script-src has no nonce`);
  if (nonce && scriptSrc.join(" ") !== `'self' 'nonce-${nonce}' 'strict-dynamic'`) problems.push(`${header}: script-src is not 'self' 'nonce-…' 'strict-dynamic': ${scriptSrc.join(" ")}`);
  if ([...policy.values()].some((sources) => sources.includes("'unsafe-inline'"))) problems.push(`${header}: 'unsafe-inline' is present`);
  if (policy.get("report-uri")?.join(" ") !== CSP_REPORT_PATH) problems.push(`${header}: report-uri is not ${CSP_REPORT_PATH}`);
  return { nonce, problems };
}

/** Parses one header value and checks what both modes share: one policy, the script-src shape, no 'unsafe-inline', report-uri. */
function checkPolicy(value: string, header: string): { policy: Map<string, string[]>; nonce: string | null; problems: string[] } {
  const policy = parseCsp(value);
  const checked = scriptProblems(policy, header);
  const joined = value.includes(", ") ? [`${header}: one value holds more than one policy (", " join)`] : [];
  return { policy, nonce: checked.nonce, problems: [...joined, ...checked.problems] };
}

function htmlProblems(html: string, nonce: string | null): string[] {
  const tags = html.match(/<script\b[^>]*>/g) ?? [];
  const problems: string[] = [];
  if (tags.length < MIN_SCRIPTS) problems.push(`expected at least ${MIN_SCRIPTS} <script> tags, found ${tags.length}`);
  if (nonce) for (const tag of tags) if (!tag.includes(`nonce="${nonce}"`)) problems.push(`a <script> tag lacks the response nonce: ${tag.slice(0, 80)}`);
  return problems;
}

function enforceProblems(r: CspResponse): { nonce: string | null; problems: string[] } {
  const problems: string[] = [];
  if (valuesOf(r, REPORT_ONLY).length > 0) problems.push(`enforce expected, but a ${REPORT_ONLY} header is present`);
  const value = single(r, ENFORCED, problems);
  if (value === null) return { nonce: null, problems };
  const checked = checkPolicy(value, ENFORCED);
  if (checked.policy.get("frame-ancestors")?.join(" ") !== "'none'") problems.push(`${ENFORCED}: frame-ancestors 'none' is missing`);
  return { nonce: checked.nonce, problems: [...problems, ...checked.problems] };
}

function reportOnlyProblems(r: CspResponse): { nonce: string | null; problems: string[] } {
  const problems: string[] = [];
  const baseline = single(r, ENFORCED, problems);
  if (baseline !== null && baseline !== CLK84_POLICY) problems.push(`report-only expected: ${ENFORCED} must be CLK-84's "${CLK84_POLICY}", got "${baseline}"`);
  const value = single(r, REPORT_ONLY, problems);
  if (value === null) return { nonce: null, problems };
  const checked = checkPolicy(value, REPORT_ONLY);
  if (checked.policy.has("frame-ancestors")) problems.push(`${REPORT_ONLY}: frame-ancestors must be left out (browsers ignore it there)`);
  return { nonce: checked.nonce, problems: [...problems, ...checked.problems] };
}

/**
 * Empty when the response is exactly what `expected` mode sends. enforce: one `content-security-policy` (one policy,
 * script-src 'self' 'nonce-n' 'strict-dynamic', frame-ancestors 'none', report-uri) and no Report-Only header.
 * report-only: one `content-security-policy-report-only` with the same script-src and report-uri and no
 * frame-ancestors, plus CLK-84's `content-security-policy: frame-ancestors 'none'`. Both: every <script> carries the
 * nonce (at least 2) and no 'unsafe-inline'.
 */
export function cspModeProblems(expected: CspMode, r: CspResponse): string[] {
  const { nonce, problems } = expected === "enforce" ? enforceProblems(r) : reportOnlyProblems(r);
  return [...problems, ...htmlProblems(r.html, nonce)];
}
