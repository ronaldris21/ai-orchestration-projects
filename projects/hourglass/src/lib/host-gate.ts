// Decides, from the Host header alone, whether this environment answers a request (CLK-181). Pure and stateless.
// An environment answers only under its own configured host (and that host's loopback twins), so a rebinding page or
// another local app can't use it under a name of their choosing. Production is configured under a name of its own,
// so its cookie is never sent to another port: requests that still arrive on a loopback literal are sent to the name.
// A request the server sent to itself (`self`, src/lib/self-request.ts) passes: it comes to the address it listens on.
import { allowedHosts, LEGACY_COOKIE_NAMES, LOOPBACK_HOSTNAMES } from "./app-origin";

export const HEALTH_PATH = "/api/health";

export type HostDecision =
  | { kind: "pass" }
  | { kind: "redirect"; location: string; clearCookies: readonly string[] }
  | { kind: "refuse" };

type HostRequest = { host: string | null; method: string; pathname: string; search: string; self: boolean };

const READ_ONLY = new Set(["GET", "HEAD"]);

function loopbackLiteral(host: string): boolean {
  try {
    const parsed = new URL(`http://${host}`);
    return parsed.host === host && LOOPBACK_HOSTNAMES.has(parsed.hostname);
  } catch {
    return false;
  }
}

export function decideHost(req: HostRequest, base: URL | null): HostDecision {
  if (req.self) return { kind: "pass" };
  const method = req.method.toUpperCase();
  if (req.pathname === HEALTH_PATH && READ_ONLY.has(method)) return { kind: "pass" };
  if (base === null || req.host === null) return { kind: "refuse" };
  const host = req.host.toLowerCase();
  if (allowedHosts(base).includes(host)) return { kind: "pass" };
  if (READ_ONLY.has(method) && !LOOPBACK_HOSTNAMES.has(base.hostname) && loopbackLiteral(host)) {
    const target = new URL(base.origin);
    target.pathname = req.pathname;
    target.search = req.search;
    return { kind: "redirect", location: target.href, clearCookies: LEGACY_COOKIE_NAMES };
  }
  return { kind: "refuse" };
}
