import "server-only";
import { pingDatabase } from "@/db/client";

export type HealthBody = {
  status: "ok" | "degraded";
  env: string;
  version: string;
  db: "ok" | "unreachable";
};

export type HealthResult = { httpStatus: 200 | 503; body: HealthBody };

type Options = { env: string; version: string; timeoutMs?: number };

/** Runs the DB ping with a timeout and maps the outcome to the health contract: 200 when the DB answers, else 503. */
export async function checkHealth(ping: () => Promise<void>, { env, version, timeoutMs = 3000 }: Options): Promise<HealthResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`db ping timed out after ${timeoutMs}ms`)), timeoutMs);
  });
  try {
    await Promise.race([ping(), timeout]);
    return { httpStatus: 200, body: { status: "ok", env, version, db: "ok" } };
  } catch {
    return { httpStatus: 503, body: { status: "degraded", env, version, db: "unreachable" } };
  } finally {
    clearTimeout(timer);
  }
}

export function checkDatabaseHealth(options: Options): Promise<HealthResult> {
  return checkHealth(pingDatabase, options);
}
