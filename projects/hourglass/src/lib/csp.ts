export type CspMode = "enforce" | "report-only";

export const CSP_HEADER: Readonly<Record<CspMode, string>> = {
  enforce: "Content-Security-Policy",
  "report-only": "Content-Security-Policy-Report-Only",
};

export function cspMode(env: Readonly<Record<string, string | undefined>>): CspMode {
  return env.HOURGLASS_CSP === "enforce" ? "enforce" : "report-only";
}

export function newNonce(): string {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
}

export function scriptCsp(nonce: string, opts: { dev: boolean; mode: CspMode }): string {
  const scriptSrc = ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...(opts.dev ? ["'unsafe-eval'"] : [])];
  const directives = [`script-src ${scriptSrc.join(" ")}`, "object-src 'none'", "base-uri 'none'"];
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
