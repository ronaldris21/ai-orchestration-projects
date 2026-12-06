import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

type Client = { sql: postgres.Sql; db: ReturnType<typeof drizzle<typeof schema>> };
const clients = new Map<string, Client>();

function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  return url;
}

/** One pooled client per DATABASE_URL, created on first use. */
function client(): Client {
  const url = databaseUrl();
  let c = clients.get(url);
  if (!c) {
    const sql = postgres(url, { max: 10, connect_timeout: 3, idle_timeout: 30 });
    c = { sql, db: drizzle(sql, { schema }) };
    clients.set(url, c);
  }
  return c;
}

export function getDb() {
  return client().db;
}

/** Resolves when the database answers a trivial query. */
export async function pingDatabase(): Promise<void> {
  await client().sql`select 1`;
}
