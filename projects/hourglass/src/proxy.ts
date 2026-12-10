// Optimistic auth gate: requests without a session cookie go to /login before any page renders. The real check is
// getContext() in every page, action and route handler (a cookie can be forged; the session table can't).
// It also sets the per-request script CSP (CLK-97, src/lib/csp.ts): Next reads the nonce from the forwarded request header.
import { getSessionCookie } from "better-auth/cookies";
import { type NextRequest, NextResponse } from "next/server";
import { CSP_HEADER, cspMode, newNonce, scriptCsp } from "@/lib/csp";

const PUBLIC = [/^\/login$/, /^\/signup$/, /^\/invite\/[^/]+$/, /^\/api\/health$/];

function withNonce(request: NextRequest): NextResponse {
  const nonce = newNonce();
  const mode = cspMode(process.env);
  const policy = scriptCsp(nonce, { dev: process.env.NODE_ENV === "development", mode });
  const headers = new Headers(request.headers);
  headers.set("content-security-policy", policy);
  headers.set("x-nonce", nonce);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set(CSP_HEADER[mode], policy);
  return response;
}

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (PUBLIC.some((re) => re.test(pathname)) || getSessionCookie(request, { cookiePrefix: "hourglass" })) {
    return withNonce(request);
  }
  const login = new URL("/login", request.url);
  if (pathname !== "/") login.searchParams.set("next", pathname + search);
  return NextResponse.redirect(login);
}

export const config = {
  // Everything except Next internals, the two file routes and the CSP report collector (it needs neither the nonce nor the auth gate).
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|api/csp-report).*)"],
};
