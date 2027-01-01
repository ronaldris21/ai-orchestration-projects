import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ProviderError } from "../provider";
import { stripeHttp } from "./stripe-http";

const KEY = ["sk", "test", "canary7f3a"].join("_");
const ANSWER = z.object({ id: z.string() });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** A call to a provider that answers with `answer`, and what was sent. */
function setup(answer: () => Response | Promise<Response>) {
  const fetchFn = vi.fn<typeof fetch>(async () => answer());
  return { call: stripeHttp({ key: KEY, fetchFn }), sent: () => fetchFn.mock.calls.map(([url, init]) => ({ url: String(url), init: init! })) };
}

async function failure(run: Promise<unknown>): Promise<ProviderError> {
  const error = await run.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ProviderError);
  return error as ProviderError;
}

afterEach(() => vi.restoreAllMocks());

describe("one request", () => {
  it("POST: fixed host, key, version and a form body", async () => {
    const { call, sent } = setup(() => json({ id: "a", more: 1 }));
    await expect(call("POST", "/v1/things", { params: { "a[b]": "1 & 2", email: "ana+1@example.test" }, answer: ANSWER, idempotencyKey: "ref-1" })).resolves.toEqual({ id: "a" });
    const [{ url, init }] = sent() as [{ url: string; init: RequestInit }];
    expect(url).toBe("https://api.stripe.com/v1/things");
    expect(init).toMatchObject({ method: "POST", redirect: "error", cache: "no-store" });
    expect(init.headers).toEqual({ Authorization: `Bearer ${KEY}`, "Stripe-Version": "2026-12-16.endive", "Idempotency-Key": "ref-1" });
    // fetch itself names the type of a URLSearchParams body: application/x-www-form-urlencoded.
    expect(init.body).toBeInstanceOf(URLSearchParams);
    expect(String(init.body)).toBe("a%5Bb%5D=1+%26+2&email=ana%2B1%40example.test");
  });

  it("GET: parameters in the address, no body and no idempotency key", async () => {
    const { call, sent } = setup(() => json({ id: "a" }));
    await call("GET", "/v1/things", { params: { limit: "100" }, answer: ANSWER });
    await call("GET", "/v1/things/x", { answer: ANSWER });
    expect(sent().map((s) => s.url)).toEqual(["https://api.stripe.com/v1/things?limit=100", "https://api.stripe.com/v1/things/x"]);
    for (const { init } of sent()) {
      expect(init.body).toBeUndefined();
      expect(init.headers).toEqual({ Authorization: `Bearer ${KEY}`, "Stripe-Version": "2026-12-16.endive" });
    }
  });

  it("waits 10 seconds at most", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const { call, sent } = setup(() => json({ id: "a" }));
    await call("GET", "/v1/things", { answer: ANSWER });
    expect(timeout).toHaveBeenCalledWith(10_000);
    expect(sent()[0]?.init.signal).toBe(timeout.mock.results[0]?.value);
  });
});

describe("what comes back", () => {
  const missing = { error: { type: "invalid_request_error", code: "resource_missing", message: "No such subscription: canary7f3a" } };
  const get = (answer: () => Response | Promise<Response>) => setup(answer).call("GET", "/v1/things/x", { answer: ANSWER });

  it("null only when Stripe says that the thing doesn't exist", async () => {
    await expect(get(() => json(missing, 404))).resolves.toBeNull();
  });

  it.each([
    ["a 404 for another reason", () => json({ error: { code: "account_invalid" } }, 404), "http-404"],
    ["a 404 from something in between", () => new Response("<h1>canary7f3a</h1>", { status: 404 }), "http-404"],
    ["resource_missing with another status", () => json(missing, 400), "http-400"],
    ["a wrong key", () => json({ error: { message: `Invalid API Key provided: ${KEY}` } }, 401), "http-401"],
    ["a key that may not", () => json({ error: { message: "canary7f3a" } }, 403), "http-403"],
    ["an idempotency key in use", () => json({ error: { code: "idempotency_key_in_use" } }, 409), "http-409"],
    ["too many requests", () => json({ error: { code: "rate_limit" } }, 429), "http-429"],
    ["a server error", () => json({ error: { message: "canary7f3a" } }, 500), "http-500"],
    ["a status from outside the list", () => json({}, 418), "http-other"],
    ["a redirect that fetch let through", () => new Response(null, { status: 302, headers: { Location: "https://example.test" } }), "http-other"],
    ["a page", () => new Response("<h1>canary7f3a</h1>"), "bad-answer"],
    ["nothing", () => new Response(null, { status: 204 }), "bad-answer"],
    ["another shape", () => json({ id: 7, name: "canary7f3a" }), "bad-answer"],
    ["no connection", () => Promise.reject(new TypeError("fetch failed", { cause: new Error("canary7f3a") })), "network"],
  ])("%s", async (_, answer, code) => {
    const error = await failure(get(answer));
    expect(error.code).toBe(code);
    expect(error).not.toHaveProperty("cause");
    expect(`${error.stack} ${JSON.stringify(error)}`).not.toContain("canary7f3a");
  });

  it.each([
    ["before the answer", (e: unknown) => Promise.reject(e)],
    ["in the middle of the answer", (e: unknown) => new Response(new ReadableStream({ pull: (c) => c.error(e) }))],
  ])("too late, %s", async (_, answer) => {
    const reason = new DOMException("The operation was aborted due to timeout", "TimeoutError");
    vi.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort(reason));
    expect((await failure(get(() => answer(reason)))).code).toBe("timeout");
  });
});

describe("the key stays with Stripe", () => {
  const servers: Server[] = [];
  const serve = async (listener: RequestListener) => {
    const server = createServer(listener);
    servers.push(server);
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };
  afterEach(() => servers.splice(0).forEach((s) => s.close()));

  it("follows no redirect", async () => {
    const seen: string[] = [];
    const other = await serve((req, res) => {
      seen.push("other");
      res.end(JSON.stringify({ id: "a" }));
    });
    const first = await serve((req, res) => {
      seen.push(`first ${req.headers.authorization === `Bearer ${KEY}`}`);
      res.writeHead(307, { Location: other }).end();
    });
    // The real fetch with our real options; only the host is replaced, so that nothing leaves this machine.
    const call = stripeHttp({ key: KEY, fetchFn: (url, init) => fetch(String(url).replace("https://api.stripe.com", first), init) });
    expect((await failure(call("POST", "/v1/things", { params: { a: "1" }, answer: ANSWER }))).code).toBe("network");
    expect(seen).toEqual(["first true"]);
  });
});
