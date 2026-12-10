export type CspMode = "enforce" | "report-only";

export const CSP_HEADER: Readonly<Record<CspMode, string>> = {
  enforce: "Content-Security-Policy",
  "report-only": "Content-Security-Policy-Report-Only",
};

export const CSP_REPORT_PATH = "/api/csp-report";
/** First path segment of `pnpm csp:report --probe`'s synthetic report: the sender, the collector and the soak reader must agree on it. */
export const CSP_PROBE_PREFIX = "/__csp_probe-";

/** CLK-168b flips this one line to "enforce". The rehearsal follows it: it runs production's image on a production copy. */
const PRODUCTION_CSP: CspMode = "report-only";

export const CSP_MODE_BY_ENV: Readonly<Record<string, CspMode>> = {
  development: "enforce",
  testing: "enforce",
  e2e: "enforce",
  preview: "enforce",
  "ci-standin": "enforce",
  production: PRODUCTION_CSP,
  rehearsal: PRODUCTION_CSP,
};

/** What a deployed APP_ENV must run; null for an env the table doesn't name (the smoke fails on null). */
export function expectedCspMode(appEnv: string | undefined): CspMode | null {
  return appEnv !== undefined && Object.hasOwn(CSP_MODE_BY_ENV, appEnv) ? (CSP_MODE_BY_ENV[appEnv] ?? null) : null;
}

/** HOURGLASS_CSP if exactly "enforce" | "report-only"; else NODE_ENV=development → "report-only"; else the table; else "enforce". */
export function cspMode(env: Readonly<Record<string, string | undefined>>): CspMode {
  if (env.HOURGLASS_CSP === "enforce" || env.HOURGLASS_CSP === "report-only") return env.HOURGLASS_CSP;
  if (env.NODE_ENV === "development") return "report-only";
  return expectedCspMode(env.APP_ENV) ?? "enforce";
}

export function newNonce(): string {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
}

export function scriptCsp(nonce: string, opts: { dev: boolean; mode: CspMode }): string {
  const scriptSrc = ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...(opts.dev ? ["'unsafe-eval'"] : [])];
  const directives = [`script-src ${scriptSrc.join(" ")}`, "object-src 'none'", "base-uri 'none'", `report-uri ${CSP_REPORT_PATH}`];
  if (opts.mode === "enforce") directives.push("frame-ancestors 'none'");
  return directives.join("; ");
}

export function parseCsp(value: string): Map<string, string[]> {
  const policy = new Map<string, string[]>();
  for (const directive of value.split(";")) {
    const [name, ...sources] = directive.trim().split(/\s+/);
    if (name) policy.set(name.toLowerCase(), sources);
  }
  return policy;
}
