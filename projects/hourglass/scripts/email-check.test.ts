import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emailCheck } from "./email-check";
import { PROJECT_ROOT } from "./lib/env";

// No test reads an env file or reaches a provider: the settings are made up and the requests go to loopback.
const CANARY = "canary-7f3a";
const http = {
  EMAIL_TRANSPORT: "http",
  EMAIL_HTTP_URL: `https://mail.example.com/${CANARY}`,
  EMAIL_HTTP_KEY: `key-${CANARY}`,
  EMAIL_FROM: `Acme <${CANARY}-from@example.com>`,
};
const TO = `${CANARY}-to@example.com`;
const ARGS = ["--env", "testing", "--to", TO];

const closers: (() => void)[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  closers.splice(0).forEach((close) => close());
});

/** The check with `vars` as the env file. Requests for the configured address are answered by a server on loopback. */
async function check(vars: Record<string, string>, o: { args?: string[]; status?: number; body?: string; fail?: "drop" } = {}) {
  const requests: { asked: string; body: string }[] = [];
  const read: string[] = [];
  const lines: string[] = [];
  const server = createServer((req, res) => {
    req.resume();
    if (o.fail === "drop") return void res.socket?.destroy();
    res.writeHead(o.status ?? 200).end(o.body ?? '{"id":"provider-1"}');
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  closers.push(() => {
    server.closeAllConnections();
    server.close();
  });
  const code = await emailCheck(o.args ?? ARGS, {
    readEnv: (env) => {
      read.push(env);
      return vars;
    },
    fetchFn: (url, init) => {
      requests.push({ asked: String(url), body: String(init?.body) });
      return fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`, init);
    },
    print: (line) => lines.push(line),
  });
  return { code, requests, read, out: lines.join("\n") };
}

describe("email:check", () => {
  it("sends one message with the env file's settings and shows only the provider's id", async () => {
    const { code, requests, read, out } = await check(http);
    expect(code).toBe(0);
    expect(read).toEqual(["testing"]);
    expect(requests.map((r) => r.asked)).toEqual([http.EMAIL_HTTP_URL]);
    expect(JSON.parse(requests[0]?.body ?? "")).toMatchObject({ from: http.EMAIL_FROM, to: [TO], subject: "Email check" });
    expect(out).toContain("provider-1");
    expect(out).not.toContain(CANARY);
  });

  it("reports a refusal by its code, without the provider's words", async () => {
    const { code, out } = await check(http, { status: 403, body: `{"message":"${CANARY}"}` });
    expect(code).toBe(1);
    expect(out).toContain("http-403");
    expect(out).not.toContain(CANARY);
  });

  it.each([
    ["bad-answer", { body: "<html></html>" }],
    ["network", { fail: "drop" as const }],
    ["http-504", { status: 504 }],
    ["timeout", {}],
  ])("does not claim that nothing was sent after %s", async (code, o) => {
    // What the 10 s limit does to a request, without the wait: its signal has already ended.
    const limit = code === "timeout" ? vi.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort()) : null;
    const { code: exit, out } = await check(http, o);
    if (limit) expect(limit).toHaveBeenCalledWith(10_000);
    expect(exit).toBe(1);
    expect(out).toContain(code);
    expect(out).toContain("may have been sent");
    expect(out).not.toContain("Not sent");
  });

  it.each([TO, `to:${CANARY}`, "a".repeat(101)])("does not print %s as the provider's id", async (id) => {
    const { code, out } = await check(http, { body: JSON.stringify({ id }) });
    expect(code).toBe(0);
    expect(out).toContain("accepted the message");
    expect(out).not.toContain(id);
  });

  it("does not print the key when the provider answers with it", async () => {
    const { out } = await check(http, { body: JSON.stringify({ id: http.EMAIL_HTTP_KEY }) });
    expect(out).not.toContain(CANARY);
  });

  it("names the settings that are missing, and sends nothing", async () => {
    const { code, requests, out } = await check({ EMAIL_TRANSPORT: "http", EMAIL_HTTP_KEY: http.EMAIL_HTTP_KEY });
    expect(code).toBe(1);
    expect(requests).toEqual([]);
    expect(out).toContain("EMAIL_HTTP_URL, EMAIL_FROM");
    expect(out).not.toContain(CANARY);
  });

  it.each([
    ["testing", {}, "is off"],
    ["testing", { EMAIL_TRANSPORT: "mailbox" }, "is mailbox"],
    ["production", { EMAIL_TRANSPORT: "mailbox" }, "not allowed in this environment"],
  ])("has nothing to check on %s with %o", async (env, vars, says) => {
    const { code, requests, out } = await check(vars, { args: ["--env", env, "--to", TO] });
    expect(code).toBe(1);
    expect(requests).toEqual([]);
    expect(out).toContain(says);
  });

  it.each([
    [[]],
    [["--to", TO]],
    [["--env", "testing"]],
    [["--env", "prod", "--to", TO]],
    [["--env=testing", "--to", TO]],
    [["--env", "testing", "--to", "nobody"]],
    [["--env", "testing", "--to", TO, "--force"]],
  ])("refuses %j before it reads a setting", async (args) => {
    const { code, read, requests, out } = await check(http, { args });
    expect(code).toBe(2);
    expect(read).toEqual([]);
    expect(requests).toEqual([]);
    expect(out).toContain("usage: pnpm email:check --env");
  });

  // `server-only` throws under plain tsx: this runs the command as package.json writes it. With no arguments it reads nothing.
  it("loads the way package.json runs it", () => {
    const { scripts } = JSON.parse(readFileSync(join(PROJECT_ROOT, "package.json"), "utf8")) as { scripts: Record<string, string> };
    const [bin = "", ...args] = (scripts["email:check"] ?? "").split(" ");
    const run = spawnSync(join(PROJECT_ROOT, "node_modules/.bin", bin), args, { cwd: PROJECT_ROOT, encoding: "utf8" });
    expect(run.stderr + run.stdout).toContain("usage: pnpm email:check --env");
    expect(run.status).toBe(2);
  });
});
