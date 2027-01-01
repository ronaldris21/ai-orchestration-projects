import { PORTS } from "../../src/config/ports";

// The URL each long-lived environment is configured under (CLK-181). infra/docker-compose*.yml carries the same values as
// constants (tests/unit/compose-app-urls.test.ts keeps the two equal). Production lives under a name of its own:
// browsers scope cookies by host name and not by port, so a name that no other app answers keeps its session cookie
// from every other port on this machine. Never configure an environment under `*.hourglass.localhost` (a sibling name
// could set `Domain=hourglass.localhost` cookies on some browsers).
export const APP_URLS = {
  development: `http://localhost:${PORTS.app.development}`,
  testing: `http://localhost:${PORTS.app.testing}`,
  production: `http://hourglass.localhost:${PORTS.app.production}`,
} as const;

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Hostnames of APP_URLS that are names rather than loopback literals. */
export const NAMED_APP_HOSTNAMES: ReadonlySet<string> = new Set(
  Object.values(APP_URLS)
    .map((url) => new URL(url).hostname)
    .filter((hostname) => !LOOPBACK.has(hostname)),
);

/**
 * The same URL with its host replaced by 127.0.0.1, for Node. The macOS resolver does not resolve `*.localhost`
 * (browsers and curl do), so every script that talks to an environment dials the IPv4 loopback.
 */
export function loopbackProbe(url: string | URL): URL {
  const probe = new URL(url);
  probe.hostname = "127.0.0.1";
  return probe;
}
