// Optimistic auth gate: requests without a session cookie go to /login before any page renders, except the public pages.
// `/` is the landing page for them, and the way into the app for everyone else (CLK-100). The real check is
// getContext() in every page, action and route handler (a cookie can be forged; the session table can't).
// First it refuses any request whose Host is not this environment's own (CLK-181, src/lib/host-gate.ts).
// It also sets the per-request script CSP (CLK-97, src/lib/csp.ts): Next reads the nonce from the forwarded request header.
import { getSessionCookie } from "better-auth/cookies";
import { type NextRequest, NextResponse } from "next/server";
import { HOME_HREF } from "@/config/home";
import { appBaseUrl, sessionCookiePrefix } from "@/lib/app-origin";
import { CSP_HEADER, cspMode, newNonce, scriptCsp } from "@/lib/csp";
import { decideHost } from "@/lib/host-gate";
import { isSelfRequest, markForSelf, SELF_HEADER } from "@/lib/self-request";

const PUBLIC = [/^\/$/, /^\/login$/, /^\/signup$/, /^\/(privacy|terms)$/, /^\/invite\/[^/]+$/, /^\/account\/deleted$/, /^\/api\/health$/, /^\/api\/mailbox$/, /^\/api\/billing\/webhook\/[a-z]+$/];

function withNonce(request: NextRequest): NextResponse {
  const nonce = newNonce();
  const mode = cspMode(process.env);
  const policy = scriptCsp(nonce, { dev: process.env.NODE_ENV === "development", mode });
  const headers = new Headers(request.headers);
  headers.set("content-security-policy", policy);
  headers.set("x-nonce", nonce);
  markForSelf(headers, request.method);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set(CSP_HEADER[mode], policy);
  return response;
}

function hostResponse(request: NextRequest): NextResponse | null {
  const { pathname, search } = request.nextUrl;
  const { method } = request;
  const host = request.headers.get("host");
  const self = isSelfRequest({ host, method, key: request.headers.get(SELF_HEADER) }, process.env.PORT);
  const decision = decideHost({ host, method, pathname, search, self }, appBaseUrl(process.env));
  if (decision.kind === "pass") return null;
  if (decision.kind === "refuse") {
    return new NextResponse("Misdirected Request", { status: 421, headers: { "content-type": "text/plain", "cache-control": "no-store" } });
  }
  const response = NextResponse.redirect(decision.location, 307);
  response.headers.set("cache-control", "no-store");
  for (const name of decision.clearCookies) response.cookies.set(name, "", { path: "/", maxAge: 0 });
  return response;
}

export function proxy(request: NextRequest) {
  const misdirected = hostResponse(request);
  if (misdirected) return misdirected;
  const { pathname, search } = request.nextUrl;
  const hasSession = Boolean(getSessionCookie(request, { cookiePrefix: sessionCookiePrefix(process.env.APP_ENV) }));
  if (hasSession && pathname === "/") return NextResponse.redirect(new URL(HOME_HREF, request.url));
  if (hasSession || PUBLIC.some((re) => re.test(pathname))) return withNonce(request);
  const login = new URL("/login", request.url);
  login.searchParams.set("next", pathname + search);
  return NextResponse.redirect(login);
}

export const config = {
  // Everything except Next internals, the two file routes and the CSP report collector (it needs neither the nonce nor the auth gate).
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|api/csp-report).*)"],
};
