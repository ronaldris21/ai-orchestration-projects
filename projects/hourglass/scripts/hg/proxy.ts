import { type IncomingHttpHeaders, createServer, request as httpRequest } from "node:http";
import { connect } from "node:net";
import type { AddressInfo } from "node:net";
import { NAMED_APP_HOSTNAMES } from "../lib/app-urls";
import { type Access, onTarget, portOf, requestAllowed } from "./policy";

export type Blocked = { url: string; method: string; reason: string };
export type Proxy = { server: string; close: () => Promise<void> };

const HOP_BY_HOP = ["proxy-connection", "proxy-authorization", "keep-alive"];

function forwardHeaders(headers: IncomingHttpHeaders): IncomingHttpHeaders {
  const out = { ...headers };
  for (const h of HOP_BY_HOP) delete out[h];
  return out;
}

/**
 * Where the proxy connects for a target host. A loopback literal is dialed as itself (unbracketed); a name an environment
 * is configured under (hourglass.localhost) is dialed at 127.0.0.1, because Node can't resolve `*.localhost`. The browser's
 * own Host header is forwarded unchanged, so the app sees the name.
 */
export function dialHost(hostname: string): string {
  return NAMED_APP_HOSTNAMES.has(hostname) ? "127.0.0.1" : hostname.replace(/^\[|\]$/g, "");
}

/** "host:port" of a CONNECT request, compared with the target's host and port. */
function connectOnTarget(authority: string, target: URL): boolean {
  try {
    const url = new URL(`http://${authority}`);
    return url.hostname === target.hostname && portOf(url) === portOf(target);
  } catch {
    return false;
  }
}

/**
 * The browser's only way out: an HTTP proxy in this process that checks every request against the target policy,
 * including each hop of a redirect chain (the browser sends each hop here as a new request) and every WebSocket
 * (browsers tunnel ws:// through CONNECT). Redirects pass through unfollowed. Blocked requests get a 403 and are
 * reported to `onBlocked`; they never reach their host.
 */
export async function startProxy(target: URL, access: Access, onBlocked: (b: Blocked) => void): Promise<Proxy> {
  const server = createServer((req, res) => {
    const method = req.method ?? "GET";
    const raw = req.url ?? "";
    if (!requestAllowed({ url: raw, method }, target, access)) {
      onBlocked({ url: raw, method, reason: onTarget(raw, target) ? "read-only target" : "off target" });
      req.resume();
      res.writeHead(403, { "content-type": "text/plain" }).end("blocked by hg");
      return;
    }
    const url = new URL(raw);
    const upstream = httpRequest(
      { hostname: dialHost(url.hostname), port: portOf(url), method, path: `${url.pathname}${url.search}`, headers: forwardHeaders(req.headers) },
      (up) => {
        res.writeHead(up.statusCode ?? 502, up.headers);
        up.pipe(res);
      },
    );
    upstream.on("error", () => {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
    req.pipe(upstream);
  });
  server.on("connect", (req, socket, head) => {
    const authority = req.url ?? "";
    if (access !== "write" || !connectOnTarget(authority, target)) {
      onBlocked({ url: authority, method: "CONNECT", reason: connectOnTarget(authority, target) ? "read-only target" : "off target" });
      socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      return;
    }
    const upstream = connect(portOf(target), dialHost(target.hostname), () => {
      socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    upstream.on("error", () => socket.destroy());
    socket.on("error", () => upstream.destroy());
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    server: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
