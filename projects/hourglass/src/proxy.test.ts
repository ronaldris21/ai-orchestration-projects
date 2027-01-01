import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SELF_HEADER, selfKey } from "@/lib/self-request";
import { proxy } from "./proxy";

const NAME = "hourglass.localhost:3200";
const INNER = "localhost:3000";
const SESSION = { cookie: "hourglass-e2e.session_token=any" };
const SENT: Record<string, string>[] = [{}, { [SELF_HEADER]: "theirs" }];
/** How NextResponse.next() carries a request header inward; Next takes these off the response. */
const inward = (response: Response) => response.headers.get(`x-middleware-request-${SELF_HEADER}`);

function ask(method: string, host: string, headers: Record<string, string> = {}, path = "/tracker") {
  return proxy(new NextRequest(`http://${host}${path}`, { method, headers: { host, ...headers } }));
}

beforeEach(() => {
  vi.stubEnv("APP_ENV", "e2e");
  vi.stubEnv("APP_URL", `http://${NAME}`);
  vi.stubEnv("BETTER_AUTH_URL", `http://${NAME}`);
  vi.stubEnv("PORT", "3000");
});
afterEach(() => vi.unstubAllEnvs());

describe("what the proxy hands inward", () => {
  it.each(SENT)("is the server's own key on a POST, whatever the caller sent (%j)", (sent) => {
    expect(inward(ask("POST", NAME, { ...SESSION, ...sent }))).toBe(selfKey);
  });

  it.each(SENT)("is no key on a GET (%j)", (sent) => {
    const response = ask("GET", NAME, { ...SESSION, ...sent });
    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(inward(response)).toBeNull();
  });
});

describe("the server's own request", () => {
  it("passes on the address it listens on, and keeps no key for a GET", () => {
    const response = ask("GET", INNER, { ...SESSION, [SELF_HEADER]: selfKey });
    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(inward(response)).toBeNull();
  });

  it("still goes to the login page without a session", () => {
    const response = ask("GET", INNER, { [SELF_HEADER]: selfKey });
    expect(response.status).toBe(307);
    expect(new URL(response.headers.get("location")!).pathname).toBe("/login");
  });

  it("is not taken for one on another port or host", () => {
    expect(ask("POST", "localhost:3200", { ...SESSION, [SELF_HEADER]: selfKey }).status).toBe(421);
    expect(ask("POST", "rebind.example:3000", { ...SESSION, [SELF_HEADER]: selfKey }).status).toBe(421);
  });
});

it("an answer that hands nothing inward tells no key", () => {
  const answers = [
    ask("POST", INNER, { ...SESSION, [SELF_HEADER]: "theirs" }),
    ask("GET", INNER, { ...SESSION, [SELF_HEADER]: "theirs" }),
    ask("POST", NAME, { [SELF_HEADER]: "theirs" }),
  ];
  expect(answers.map((a) => a.status)).toEqual([421, 307, 307]);
  for (const answer of answers) expect(JSON.stringify([...answer.headers])).not.toMatch(new RegExp(`${SELF_HEADER}|${selfKey}`));
});
