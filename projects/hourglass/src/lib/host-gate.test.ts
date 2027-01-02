import { describe, expect, it } from "vitest";
import { decideHost, type HostDecision } from "./host-gate";

const NAMED = new URL("http://hourglass.localhost:3200");
const LOOP = new URL("http://localhost:3100");
const req = (host: string | null, over: Partial<{ method: string; pathname: string; search: string; self: boolean }> = {}) => ({ host, method: "GET", pathname: "/tracker", search: "", self: false, ...over });
const LEGACY = ["hourglass.session_token", "hourglass.session_data", "hourglass.dont_remember"];

describe("decideHost with a named base (production)", () => {
  it.each(["GET", "POST", "HEAD", "PUT"])("passes the configured name for %s", (method) => {
    expect(decideHost(req("hourglass.localhost:3200", { method }), NAMED)).toEqual({ kind: "pass" });
  });

  it("compares the host case-insensitively", () => {
    expect(decideHost(req("HOURGLASS.LOCALHOST:3200"), NAMED)).toEqual({ kind: "pass" });
  });

  it.each(["127.0.0.1:3200", "localhost:3200", "[::1]:3200"])("redirects GET and HEAD on the loopback literal %s to the name, keeping path and query", (host) => {
    for (const method of ["GET", "HEAD"]) {
      expect(decideHost(req(host, { method, pathname: "/reports", search: "?from=2026-01-01" }), NAMED)).toEqual<HostDecision>({
        kind: "redirect",
        location: "http://hourglass.localhost:3200/reports?from=2026-01-01",
        clearCookies: LEGACY,
      });
    }
  });

  it.each(["127.0.0.1:3200", "localhost:3200", "[::1]:3200"])("refuses POST on %s (a POST cannot be redirected)", (host) => {
    expect(decideHost(req(host, { method: "POST" }), NAMED)).toEqual({ kind: "refuse" });
  });

  it("refuses another environment's port under the name", () => {
    expect(decideHost(req("hourglass.localhost:3100"), NAMED)).toEqual({ kind: "refuse" });
  });

  it("refuses the name with a trailing dot", () => {
    expect(decideHost(req("hourglass.localhost.:3200"), NAMED)).toEqual({ kind: "refuse" });
  });

  it.each(["GET", "POST"])("refuses a foreign host for %s", (method) => {
    expect(decideHost(req("evil.example:3200", { method }), NAMED)).toEqual({ kind: "refuse" });
  });

  it("refuses a missing Host and an unparsable one", () => {
    expect(decideHost(req(null), NAMED)).toEqual({ kind: "refuse" });
    expect(decideHost(req("a b:3200"), NAMED)).toEqual({ kind: "refuse" });
    expect(decideHost(req("http://evil.example"), NAMED)).toEqual({ kind: "refuse" });
  });

  it("keeps the redirect on the configured origin for a path that starts with //", () => {
    const d = decideHost(req("127.0.0.1:3200", { pathname: "//evil.example/x" }), NAMED);
    expect(d).toMatchObject({ kind: "redirect", location: "http://hourglass.localhost:3200//evil.example/x" });
    expect(new URL((d as { location: string }).location).origin).toBe("http://hourglass.localhost:3200");
  });
});

describe("decideHost with a loopback base (development, testing, previews)", () => {
  it.each(["localhost:3100", "127.0.0.1:3100", "[::1]:3100"])("passes %s, the twin spellings of the same port", (host) => {
    expect(decideHost(req(host, { method: "POST" }), LOOP)).toEqual({ kind: "pass" });
  });

  it.each(["127.0.0.1:3200", "evil.example:3100", "hourglass.localhost:3100"])("refuses %s", (host) => {
    expect(decideHost(req(host), LOOP)).toEqual({ kind: "refuse" });
  });

  it("never redirects, because the base is itself a loopback literal", () => {
    expect(decideHost(req("127.0.0.1:3999"), LOOP)).toEqual({ kind: "refuse" });
  });
});

describe("decideHost and /api/health", () => {
  it.each(["evil.example", "app-prod:3000", "127.0.0.1:3000", "hourglass.localhost:3200"])("passes GET and HEAD under Host %s", (host) => {
    for (const method of ["GET", "HEAD"]) expect(decideHost(req(host, { method, pathname: "/api/health" }), NAMED)).toEqual({ kind: "pass" });
  });

  it("refuses POST /api/health under a foreign host", () => {
    expect(decideHost(req("evil.example", { method: "POST", pathname: "/api/health" }), NAMED)).toEqual({ kind: "refuse" });
  });

  it("does not exempt other paths under /api/health", () => {
    expect(decideHost(req("evil.example", { pathname: "/api/health/x" }), NAMED)).toEqual({ kind: "refuse" });
  });
});

describe("decideHost without a configured base", () => {
  it("refuses everything except health", () => {
    expect(decideHost(req("localhost:3000"), null)).toEqual({ kind: "refuse" });
    expect(decideHost(req("evil.example", { pathname: "/api/health" }), null)).toEqual({ kind: "pass" });
  });
});

describe("decideHost and the server's own request", () => {
  it.each([
    ["a named base", NAMED],
    ["a loopback base on another port", LOOP],
  ])("passes it with %s, where the same request from outside does not", (_name, base) => {
    for (const method of ["GET", "HEAD", "POST"]) {
      for (const host of ["localhost:3000", "127.0.0.1:3000", "[::1]:3000"]) {
        expect(decideHost(req(host, { method, self: true }), base)).toEqual({ kind: "pass" });
        expect(decideHost(req(host, { method }), base)).not.toEqual({ kind: "pass" });
      }
    }
  });
});
