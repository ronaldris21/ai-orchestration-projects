// Smoke check for the database MCP servers (CLK-67): node scripts/mcp-check.mjs <port> "<sql>"
// 1. DNS-rebinding probes that must be refused (foreign Host -> 421, any Origin -> 403).
// 2. Opens the SSE stream, runs initialize + tools/list + one execute_sql call, prints the results.
import http from "node:http";
const [port = "3400", sql = "select 1 as ok"] = process.argv.slice(2);
const base = `http://127.0.0.1:${port}`;
const probe = (headers) =>
  new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port: Number(port), path: "/sse", headers: { accept: "text/event-stream", ...headers }, timeout: 5000 }, (r) => {
      r.destroy();
      resolve(r.statusCode);
    });
    req.on("timeout", () => req.destroy(new Error("probe timed out")));
    req.on("error", reject);
    req.end();
  });
const refusals = [
  ["foreign Host", { host: `evil.example:${port}` }, 421],
  ["foreign Host and Origin", { host: `evil.example:${port}`, origin: `http://evil.example:${port}` }, 421],
  ["Origin on a local Host", { origin: "http://evil.example" }, 403],
];
for (const [name, headers, want] of refusals) {
  const got = await probe(headers);
  console.log(`rebinding probe (${name}): ${got}`);
  if (got !== want) {
    console.error(`FAIL: expected ${want}`);
    process.exit(1);
  }
}
const started = Date.now();
const res = await fetch(`${base}/sse`, { headers: { accept: "text/event-stream" }, signal: AbortSignal.timeout(10000) });
if (!res.ok) {
  console.error(`FAIL: /sse answered ${res.status}`);
  process.exit(1);
}
const reader = res.body.getReader();
const dec = new TextDecoder();
const waiting = new Map();
let endpoint;
let buf = "";
let onEndpoint;
const endpointReady = new Promise((r) => (onEndpoint = r));
(async () => {
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buf += dec.decode(value, { stream: true }).replace(/\r\n/g, "\n");
    let i;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const ev = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const type = /^event: (.*)$/m.exec(ev)?.[1];
      const data = /^data: (.*)$/m.exec(ev)?.[1];
      if (type === "endpoint") {
        endpoint = data;
        console.log(`endpoint event after ${Date.now() - started} ms`);
        onEndpoint();
      } else if (type === "message") {
        const m = JSON.parse(data);
        waiting.get(m.id)?.(m);
      }
    }
  }
})();
await Promise.race([endpointReady, new Promise((_, rej) => setTimeout(() => rej(new Error("no endpoint event within 5 s")), 5000))]);
let n = 0;
const post = (body) =>
  fetch(base + endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", ...body }) });
const call = (method, params) => {
  const id = ++n;
  const p = new Promise((r) => waiting.set(id, r));
  void post({ id, method, params });
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${method} timed out`)), 30000))]);
};
const init = await call("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "mcp-check", version: "1" } });
console.log("server:", init.result.serverInfo.name);
await post({ method: "notifications/initialized" });
const tools = await call("tools/list", {});
console.log("tools:", tools.result.tools.map((t) => t.name).join(", "));
const q = await call("tools/call", { name: "execute_sql", arguments: { sql } });
console.log("isError:", Boolean(q.result?.isError), "|", (q.result?.content?.[0]?.text ?? JSON.stringify(q.error)).slice(0, 400));
await reader.cancel();
