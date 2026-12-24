import { describe, expect, it } from "vitest";
import { type CspMode, scriptCsp } from "../../src/lib/csp";
import { type CspResponse, cspModeProblems } from "./csp-smoke";

const N = "AAAAAAAAAAAAAAAAAAAAAA==";
const CLK84 = "frame-ancestors 'none'";
type Header = { name: string; value: string };

function html(nonce = N, scripts = 3): string {
  return `<html><head>${Array.from({ length: scripts }, () => `<script nonce="${nonce}" src="/a.js"></script>`).join("")}</head><body></body></html>`;
}

/** The headers each mode really sends: the proxy's policy plus CLK-84's next.config.ts header where the proxy's is report-only. */
function real(mode: CspMode, nonce = N): Header[] {
  const policy = scriptCsp(nonce, { dev: false, mode });
  return mode === "enforce"
    ? [{ name: "Content-Security-Policy", value: policy }]
    : [
        { name: "Content-Security-Policy", value: CLK84 },
        { name: "Content-Security-Policy-Report-Only", value: policy },
      ];
}

const response = (headers: Header[], body = html()): CspResponse => ({ headers, html: body });
const without = (headers: Header[], name: string) => headers.filter((h) => h.name.toLowerCase() !== name);

describe("cspModeProblems: the real headers of each mode pass", () => {
  it.each(["enforce", "report-only"] as const)("%s", (mode) => {
    expect(cspModeProblems(mode, response(real(mode)))).toEqual([]);
  });

  it("compares header names case-insensitively", () => {
    const lower = real("report-only").map((h) => ({ ...h, name: h.name.toLowerCase() }));
    expect(cspModeProblems("report-only", response(lower))).toEqual([]);
  });
});

describe("cspModeProblems: anything else is a problem", () => {
  const bad = (expected: CspMode, r: CspResponse) => expect(cspModeProblems(expected, r).length).toBeGreaterThan(0);

  it("enforce expected but the report-only headers", () => bad("enforce", response(real("report-only"))));
  it("report-only expected but the enforce headers", () => bad("report-only", response(real("enforce"))));

  it("enforce plus a stray Report-Only header", () => {
    bad("enforce", response([...real("enforce"), { name: "Content-Security-Policy-Report-Only", value: scriptCsp(N, { dev: false, mode: "report-only" }) }]));
  });

  it("two content-security-policy entries", () => {
    const [policy] = real("enforce");
    bad("enforce", response([policy!, policy!]));
  });

  it("one value holding two policies joined with a comma", () => {
    const [policy] = real("enforce");
    bad("enforce", response([{ name: policy!.name, value: `${policy!.value}, ${CLK84}` }]));
  });

  it("no nonce in script-src", () => {
    const value = scriptCsp(N, { dev: false, mode: "enforce" }).replace(`'nonce-${N}' `, "");
    bad("enforce", response([{ name: "content-security-policy", value }]));
  });

  it("a script with another nonce", () => {
    bad("enforce", response(real("enforce"), html(N) + `<script nonce="BBBBBBBBBBBBBBBBBBBBBB=="></script>`));
  });

  it("a script with no nonce", () => bad("enforce", response(real("enforce"), html() + "<script>1</script>")));
  it("fewer than 2 scripts", () => bad("enforce", response(real("enforce"), html(N, 1))));

  it("no frame-ancestors under enforce", () => {
    const value = scriptCsp(N, { dev: false, mode: "report-only" });
    bad("enforce", response([{ name: "content-security-policy", value }]));
  });

  it("CLK-84's header missing under report-only", () => bad("report-only", response(without(real("report-only"), "content-security-policy"))));
  it("report-only carrying frame-ancestors", () => {
    const value = scriptCsp(N, { dev: false, mode: "enforce" });
    bad("report-only", response([{ name: "Content-Security-Policy", value: CLK84 }, { name: "Content-Security-Policy-Report-Only", value }]));
  });

  it("no report-uri", () => {
    const value = scriptCsp(N, { dev: false, mode: "enforce" }).replace(/; report-uri \S+/, "");
    bad("enforce", response([{ name: "content-security-policy", value }]));
  });

  it("'unsafe-inline' present", () => {
    const value = scriptCsp(N, { dev: false, mode: "enforce" }).replace("'strict-dynamic'", "'strict-dynamic' 'unsafe-inline'");
    bad("enforce", response([{ name: "content-security-policy", value }]));
  });

  it("names the problem", () => {
    expect(cspModeProblems("enforce", response(real("report-only"))).join("\n")).toMatch(/content-security-policy/i);
  });
});
