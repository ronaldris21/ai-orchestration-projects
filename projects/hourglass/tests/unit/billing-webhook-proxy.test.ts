// CLK-457: the payment provider's requests have no session, so the proxy lets them through to the signature check. Only
// this address, and only for our own host.
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { proxy } from "@/proxy";

beforeEach(() => {
  vi.stubEnv("BETTER_AUTH_URL", "https://app.example.test");
});
afterEach(() => {
  vi.unstubAllEnvs();
});
const post = (path: string, host = "app.example.test") => proxy(new NextRequest(`https://${host}${path}`, { method: "POST", headers: { host } }));

it("lets the webhook address through without a session", () => {
  expect(post("/api/billing/webhook/stripe").headers.get("x-middleware-next")).toBe("1");
});

it("refuses it for another host", () => {
  expect(post("/api/billing/webhook/stripe", "other.example.test").status).toBe(421);
});

it.each(["/api/billing", "/api/billing/webhook", "/api/billing/webhook/stripe/more", "/api/billing/webhook/Stripe1", "/x/api/billing/webhook/stripe"])("sends %s to the login", (path) => {
  expect(post(path).headers.get("location")).toContain("/login?next=");
});
