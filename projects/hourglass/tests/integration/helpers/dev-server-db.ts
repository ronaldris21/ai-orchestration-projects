import { randomBytes } from "node:crypto";
import postgres from "postgres";
import { registerCleanup } from "../../../scripts/lib/cleanup";
import { runMigrations } from "../../../scripts/lib/db";
import { readEnvFile } from "../../../scripts/lib/env";

export type DevServerDb = { name: string; url: string; drop: () => Promise<void> };

/**
 * A fresh migrated database on the development server (54321), for tests of code that refuses to touch anything
 * else. It is its own database, so db-dev's data is never read or changed. Dropped by `drop()` or on SIGINT/SIGTERM.
 */
export async function createDevServerDb(): Promise<DevServerDb> {
  const base = readEnvFile("development").DATABASE_URL;
  if (!base) throw new Error("DATABASE_URL missing from .env.development");
  const name = `seedtest_${Date.now()}_${randomBytes(3).toString("hex")}`;
  const withAdmin = async <T>(fn: (sql: postgres.Sql) => Promise<T>): Promise<T> => {
    const sql = postgres(base, { max: 1, onnotice: () => {} });
    try {
      return await fn(sql);
    } finally {
      await sql.end();
    }
  };
  await withAdmin((sql) => sql.unsafe(`create database "${name}"`));
  const url = new URL(base);
  url.pathname = `/${name}`;
  let dropping: Promise<void> | undefined;
  const drop = () => {
    dropping ??= withAdmin((sql) => sql.unsafe(`drop database if exists "${name}" with (force)`)).then(() => unregister());
    return dropping;
  };
  const unregister = registerCleanup(drop);
  try {
    await runMigrations(url.toString());
  } catch (err) {
    await drop();
    throw err;
  }
  return { name, url: url.toString(), drop };
}
