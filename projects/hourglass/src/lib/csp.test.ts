import { getScriptNonceFromHeader } from "next/dist/server/app-render/get-script-nonce-from-header";
import { describe, expect, it } from "vitest";
import { CSP_MODE_BY_ENV, CSP_REPORT_PATH, cspMode, expectedCspMode, newNonce, parseCsp, scriptCsp } from "./csp";

describe("newNonce", () => {
  it("gives unique, 24-character base64 values that match Next's nonce pattern", () => {
    const nonces = new Set(Array.from({ length: 1000 }, () => newNonce()));
    expect(nonces.size).toBe(1000);
    for (const n of nonces) {
      expect(n).toMatch(/^[A-Za-z0-9+/]{22}==$/);
      expect(getScriptNonceFromHeader(scriptCsp(n, { dev: false, mode: "enforce" }))).toBe(n);
    }
  });
});

describe("scriptCsp", () => {
  const n = "AAAAAAAAAAAAAAAAAAAAAA==";

  it("enforce: nonce + strict-dynamic scripts, no objects, no base, no framing, never unsafe-inline", () => {
    const policy = parseCsp(scriptCsp(n, { dev: false, mode: "enforce" }));
    expect([...policy.keys()].sort()).toEqual(["base-uri", "frame-ancestors", "object-src", "report-uri", "script-src"]);
    expect(policy.get("script-src")).toEqual(["'self'", `'nonce-${n}'`, "'strict-dynamic'"]);
    expect(policy.get("object-src")).toEqual(["'none'"]);
    expect(policy.get("base-uri")).toEqual(["'none'"]);
    expect(policy.get("frame-ancestors")).toEqual(["'none'"]);
    expect(policy.get("report-uri")).toEqual([CSP_REPORT_PATH]);
  });

  it("reports violations to the collector in both modes and never asks for a script sample", () => {
    for (const mode of ["enforce", "report-only"] as const) {
      const value = scriptCsp(n, { dev: false, mode });
      expect(parseCsp(value).get("report-uri")).toEqual(["/api/csp-report"]);
      expect(value).not.toContain("report-sample");
      expect(value).not.toContain("'unsafe-inline'");
    }
  });

  it("report-only leaves frame-ancestors out, because browsers ignore it there", () => {
    const policy = parseCsp(scriptCsp(n, { dev: false, mode: "report-only" }));
    expect(policy.has("frame-ancestors")).toBe(false);
    expect(policy.get("script-src")).toEqual(["'self'", `'nonce-${n}'`, "'strict-dynamic'"]);
  });

  it("allows unsafe-eval only in development and never unsafe-inline", () => {
    for (const mode of ["enforce", "report-only"] as const) {
      const dev = parseCsp(scriptCsp(n, { dev: true, mode })).get("script-src");
      const prod = parseCsp(scriptCsp(n, { dev: false, mode })).get("script-src");
      expect(dev).toContain("'unsafe-eval'");
      expect(prod).not.toContain("'unsafe-eval'");
      expect(dev).not.toContain("'unsafe-inline'");
      expect(prod).not.toContain("'unsafe-inline'");
    }
  });

  it("is a nonce Next reads back", () => {
    for (const mode of ["enforce", "report-only"] as const) {
      expect(getScriptNonceFromHeader(scriptCsp(n, { dev: false, mode }))).toBe(n);
    }
  });
});

describe("the mode per env", () => {
  it("enforces on development, testing, e2e, preview and the deploy tests' ci-standin; production and rehearsal stay report-only", () => {
    for (const APP_ENV of ["testing", "development", "e2e", "preview", "ci-standin"]) expect(cspMode({ APP_ENV, NODE_ENV: "production" })).toBe("enforce");
    for (const APP_ENV of ["production", "rehearsal"]) expect(cspMode({ APP_ENV, NODE_ENV: "production" })).toBe("report-only");
  });

  it("fails closed: an unknown or unset APP_ENV enforces", () => {
    expect(cspMode({ NODE_ENV: "production" })).toBe("enforce");
    expect(cspMode({ APP_ENV: "staging-x", NODE_ENV: "production" })).toBe("enforce");
    expect(expectedCspMode("staging-x")).toBeNull();
    expect(expectedCspMode(undefined)).toBeNull();
  });

  it("HOURGLASS_CSP overrides the table only with the exact values enforce and report-only", () => {
    expect(cspMode({ APP_ENV: "production", HOURGLASS_CSP: "enforce" })).toBe("enforce");
    expect(cspMode({ APP_ENV: "testing", HOURGLASS_CSP: "report-only" })).toBe("report-only");
    for (const value of ["ENFORCE", "1", "", "Report-Only"]) {
      expect(cspMode({ APP_ENV: "testing", HOURGLASS_CSP: value })).toBe("enforce");
      expect(cspMode({ APP_ENV: "production", HOURGLASS_CSP: value })).toBe("report-only");
    }
  });

  it("next dev stays report-only", () => {
    expect(cspMode({ NODE_ENV: "development", APP_ENV: "development" })).toBe("report-only");
    expect(cspMode({ NODE_ENV: "development", HOURGLASS_CSP: "enforce" })).toBe("enforce");
  });

  it("the table is what expectedCspMode reads", () => {
    for (const [env, mode] of Object.entries(CSP_MODE_BY_ENV)) expect(expectedCspMode(env)).toBe(mode);
    expect(CSP_MODE_BY_ENV.production).toBe("report-only");
  });
});

describe("parseCsp", () => {
  it("lowercases directive names and splits sources", () => {
    expect(parseCsp("Script-Src 'self'  'nonce-x' ; object-src 'none';").get("script-src")).toEqual(["'self'", "'nonce-x'"]);
  });
});
