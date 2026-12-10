import { createServer } from "node:http";
import postgres from "postgres";

const sql = postgres(process.env.DATABASE_URL, { max: 1, onnotice: () => {} });
await sql`select 1`;

createServer(async (req, res) => {
  if (req.url === "/api/health") {
    await sql`select 1`;
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ status: "ok", db: "ok" }));
    return;
  }
  res.writeHead(404).end();
}).listen(Number(process.env.PORT), process.env.HOSTNAME, () => console.log("Ready"));
