import "server-only";
// What an id may look like, and what Postgres said, for every module that reads or writes rows.
import { z } from "zod";

/** A malformed id can't name a row, so callers treat it as not found instead of letting Postgres raise 22P02. */
export function isUuid(value: unknown): value is string {
  return z.guid().safeParse(value).success;
}

/** Postgres SQLSTATE of an error, looking through Drizzle's query-error wrapper. */
export function pgErrorCode(error: unknown): string | undefined {
  for (let e: unknown = error, depth = 0; e && typeof e === "object" && depth < 4; depth++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
    e = (e as { cause?: unknown }).cause;
  }
  return undefined;
}

export const PG_UNIQUE_VIOLATION = "23505";
export const PG_FOREIGN_KEY_VIOLATION = "23503";
/** What an `ON DELETE RESTRICT` foreign key raises when a delete is refused (NO ACTION raises 23503 instead). */
export const PG_RESTRICT_VIOLATION = "23001";
