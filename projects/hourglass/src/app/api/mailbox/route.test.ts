import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mailboxSender } from "@/server/email";
import { GET } from "./route";

beforeEach(() => {
  vi.stubEnv("APP_ENV", "testing");
  vi.stubEnv("EMAIL_TRANSPORT", "mailbox");
  vi.stubEnv("BETTER_AUTH_SECRET", "a-test-secret-of-some-length-0001");
  vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3100");
});
afterEach(() => vi.unstubAllEnvs());

const ask = (query: string) => GET(new Request(`http://localhost:3100/api/mailbox${query}`));

describe("GET /api/mailbox", () => {
  it("answers the messages of one address, and no store keeps them", async () => {
    const to = `${randomUUID()}+tag@example.test`;
    await mailboxSender()({ to, subject: "Hi", text: "text", html: "<p>html</p>" }, { id: "1", signal: new AbortController().signal });
    const res = ask(`?to=${encodeURIComponent(to)}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ messages: [{ id: "1", to, subject: "Hi", text: "text", html: "<p>html</p>", at: expect.any(String) }] });
    expect(await ask(`?to=${randomUUID()}@example.test`).json()).toEqual({ messages: [] });
  });

  it.each(["", "?to=", "?to=%20", `?to=${"a".repeat(255)}`, "?to=a%00b"])("refuses %s", async (query) => {
    const res = ask(query);
    expect(res.status).toBe(400);
    expect(await res.json()).not.toHaveProperty("messages");
  });

  it("is not there without the mailbox", () => {
    vi.stubEnv("EMAIL_TRANSPORT", "");
    expect(ask("?to=ana@example.test").status).toBe(404);
    vi.stubEnv("EMAIL_TRANSPORT", "http");
    vi.stubEnv("EMAIL_HTTP_URL", "https://mail.example.com/emails");
    vi.stubEnv("EMAIL_HTTP_KEY", "key");
    vi.stubEnv("EMAIL_FROM", "mail@example.com");
    expect(ask("?to=ana@example.test").status).toBe(404);
  });
});
