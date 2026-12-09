import { getScriptNonceFromHeader } from "next/dist/server/app-render/get-script-nonce-from-header";
import { describe, expect, it } from "vitest";
import { cspMode, newNonce, parseCsp, scriptCsp } from "./csp";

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
    expect([...policy.keys()].sort()).toEqual(["base-uri", "frame-ancestors", "object-src", "script-src"]);
    expect(policy.get("script-src")).toEqual(["'self'", `'nonce-${n}'`, "'strict-dynamic'"]);
    expect(policy.get("object-src")).toEqual(["'none'"]);
    expect(policy.get("base-uri")).toEqual(["'none'"]);
    expect(policy.get("frame-ancestors")).toEqual(["'none'"]);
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

describe("cspMode", () => {
  it("enforces only when HOURGLASS_CSP is exactly enforce", () => {
    expect(cspMode({ HOURGLASS_CSP: "enforce" })).toBe("enforce");
    for (const value of [undefined, "", "ENFORCE", "1", "report-only"]) {
      expect(cspMode({ HOURGLASS_CSP: value })).toBe("report-only");
    }
  });
});

describe("parseCsp", () => {
  it("lowercases directive names and splits sources", () => {
    expect(parseCsp("Script-Src 'self'  'nonce-x' ; object-src 'none';").get("script-src")).toEqual(["'self'", "'nonce-x'"]);
  });
});
