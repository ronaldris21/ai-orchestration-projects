import { request } from "node:http";
import { expect, test } from "./fixtures/csp";

// CLK-181: the server answers only under its configured host (src/lib/host-gate.ts). Raw node:http, because fetch (undici)
// ignores a Host header override and a browser can't send a Host that differs from the URL.
// Pages are probed at /tracker: next.config.ts redirects `/` before the proxy runs, so `/` answers 307 under any Host.
const base = new URL(process.env.E2E_BASE_URL ?? "http://127.0.0.1:0");

type Raw = { status: number; headers: Record<string, string | string[] | undefined>; body: string };

function raw(host: string, method: string, path: string): Promise<Raw> {
  return new Promise((resolve, reject) => {
    const req = request({ host: base.hostname, port: base.port, method, path, headers: method === "POST" ? { host, "content-length": "0" } : { host } }, (res) => {
      let body = "";
      res.on("data", (chunk: Buffer) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

test("a login POST under a foreign Host gets 421 and no cookie", async () => {
  const res = await raw(`rebind.example:${base.port}`, "POST", "/login");
  expect(res.status).toBe(421);
  expect(res.headers["set-cookie"]).toBeUndefined();
});

test("a page request under a foreign Host gets 421 before any page runs", async () => {
  const res = await raw(`rebind.example:${base.port}`, "GET", "/tracker");
  expect(res.status).toBe(421);
  expect(res.body).toBe("Misdirected Request");
});

test("health answers under any Host, for probes that reach the container by its own name", async () => {
  const res = await raw("app-prod:3000", "GET", "/api/health");
  expect(res.status).toBe(200);
  expect(JSON.parse(res.body)).toMatchObject({ status: "ok" });
});

test("the loopback twin of the configured host passes the gate", async () => {
  const res = await raw(`localhost:${base.port}`, "GET", "/tracker");
  expect(res.status).toBe(307);
  expect(new URL(String(res.headers.location), "http://localhost").pathname).toBe("/login");
});
