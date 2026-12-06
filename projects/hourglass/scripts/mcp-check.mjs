// Smoke check for the database MCP servers (CLK-67): node scripts/mcp-check.mjs <port> "<sql>"
// Opens the SSE stream, runs initialize + tools/list + one execute_sql call, prints the results.
const [port = "3400", sql = "select 1 as ok"] = process.argv.slice(2);
const base = `http://127.0.0.1:${port}`;
const started = Date.now();
const res = await fetch(`${base}/sse`, { headers: { accept: "text/event-stream" } });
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
await endpointReady;
let n = 0;
const post = (body) =>
  fetch(base + endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", ...body }) });
const call = (method, params) => {
  const id = ++n;
  const p = new Promise((r) => waiting.set(id, r));
  void post({ id, method, params });
  return p;
};
const init = await call("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "mcp-check", version: "1" } });
console.log("server:", init.result.serverInfo.name);
await post({ method: "notifications/initialized" });
const tools = await call("tools/list", {});
console.log("tools:", tools.result.tools.map((t) => t.name).join(", "));
const q = await call("tools/call", { name: "execute_sql", arguments: { sql } });
console.log("isError:", Boolean(q.result?.isError), "|", (q.result?.content?.[0]?.text ?? JSON.stringify(q.error)).slice(0, 400));
await reader.cancel();
