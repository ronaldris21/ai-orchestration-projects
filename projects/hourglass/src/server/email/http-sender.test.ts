import { createServer, type IncomingHttpHeaders, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { httpSender } from "./http-sender";

// Every request goes to a server of this file's own on loopback: no test reaches a provider.
const CANARY = "canary-7f3a";
const email = { to: `${CANARY}@example.com`, subject: "A subject", text: `open https://app.example.com/${CANARY}`, html: "<p>hello</p>" };
const settings = { transport: "http" as const, key: `key-${CANARY}`, from: "Acme <mail@example.com>" };

type Seen = { method?: string; path?: string; headers: IncomingHttpHeaders; body: string };
const closers: (() => void)[] = [];
afterEach(() => closers.splice(0).forEach((close) => close()));

async function provider(answer: (res: ServerResponse) => void) {
  const seen: Seen[] = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    seen.push({ method: req.method, path: req.url, headers: req.headers, body });
    answer(res);
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  closers.push(() => {
    server.closeAllConnections();
    server.close();
  });
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/emails`, seen };
}

const reply = (status: number, body: string, headers: Record<string, string> = {}) => (res: ServerResponse) => {
  res.writeHead(status, { "content-type": "application/json", ...headers }).end(body);
};
const send = (url: string, signal = new AbortController().signal, fetchFn?: typeof fetch) =>
  httpSender({ ...settings, url }, fetchFn)(email, { id: "0b7c1d0e-row", signal });

describe("httpSender", () => {
  it("posts the message once, with the key and the row id as the idempotency key", async () => {
    const { url, seen } = await provider(reply(200, '{"id":"provider-1"}'));
    expect(await send(url)).toEqual({ ok: true, providerId: "provider-1" });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ method: "POST", path: "/emails" });
    expect(seen[0]?.headers).toMatchObject({ authorization: `Bearer ${settings.key}`, "content-type": "application/json", "idempotency-key": "0b7c1d0e-row" });
    expect(JSON.parse(seen[0]?.body ?? "")).toEqual({ from: settings.from, to: [email.to], subject: email.subject, text: email.text, html: email.html });
  });

  // The provider's words can repeat the address or the link, so the result is exactly a code of ours.
  it.each([400, 413, 422])("gives up on %i: the message itself is refused", async (status) => {
    const { url } = await provider(reply(status, `{"message":"${email.to} ${CANARY}"}`));
    expect(await send(url)).toEqual({ ok: false, retry: false, code: `http-${status}` });
  });

  it.each([401, 403, 404, 409, 429, 500, 503])("tries again after %i", async (status) => {
    const { url } = await provider(reply(status, `{"message":"${CANARY}"}`));
    expect(await send(url)).toEqual({ ok: false, retry: true, code: `http-${status}` });
  });

  it.each([
    ["not JSON", `<html>${CANARY}</html>`],
    ["empty", ""],
    ["without an id", "{}"],
    ["with a number for an id", '{"id":3}'],
    ["with an empty id", '{"id":""}'],
    ["with an id of two lines", '{"id":"a\\nb"}'],
    ["with an id of 201 characters", `{"id":"${"a".repeat(201)}"}`],
  ])("does not call a 200 sent when the answer is %s", async (_, body) => {
    const { url } = await provider(reply(200, body));
    expect(await send(url)).toEqual({ ok: false, retry: true, code: "bad-answer" });
  });

  const answerOf = (bytes: number) => `{"id":"provider-1","pad":"${"a".repeat(bytes - '{"id":"provider-1","pad":""}'.length)}"}`;

  it("reads an answer of 64 KB", async () => {
    const { url } = await provider(reply(200, answerOf(64 * 1024)));
    expect(await send(url)).toEqual({ ok: true, providerId: "provider-1" });
  });

  it("calls a longer answer bad, whatever it says", async () => {
    const { url } = await provider(reply(200, answerOf(64 * 1024 + 1)));
    expect(await send(url)).toEqual({ ok: false, retry: true, code: "bad-answer" });
  });

  it.each([
    [200, "bad-answer"],
    [500, "http-500"],
  ])("does not wait for the end of a %i answer that has none, and closes the connection", async (status, code) => {
    let closed = () => {};
    const connectionClosed = new Promise<void>((done) => (closed = done));
    const { url } = await provider((res) => {
      res.on("close", closed);
      res.writeHead(status).write("a".repeat(64 * 1024 + 1));
    });
    expect(await send(url)).toEqual({ ok: false, retry: true, code });
    await connectionClosed;
  });

  it("never follows a redirect, so the key and the message go to one address", async () => {
    const other = await provider(reply(200, '{"id":"elsewhere"}'));
    const { url } = await provider(reply(307, "", { location: other.url }));
    expect(await send(url)).toEqual({ ok: false, retry: true, code: "network" });
    expect(other.seen).toEqual([]);
  });

  it("says timeout when the signal ends a request that gets no answer", async () => {
    const stop = new AbortController();
    const { url } = await provider(() => stop.abort());
    expect(await send(url, stop.signal)).toEqual({ ok: false, retry: true, code: "timeout" });
  });

  it("says timeout when the signal ends an answer that stops halfway", async () => {
    const stop = new AbortController();
    const { url } = await provider((res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.write('{"id":');
    });
    const abortAfterHeaders: typeof fetch = async (input, init) => {
      const response = await fetch(input, init);
      stop.abort();
      return response;
    };
    expect(await send(url, stop.signal, abortAfterHeaders)).toEqual({ ok: false, retry: true, code: "timeout" });
  });

  it("says network when the connection drops", async () => {
    const { url } = await provider((res) => res.socket?.destroy());
    expect(await send(url)).toEqual({ ok: false, retry: true, code: "network" });
  });
});
