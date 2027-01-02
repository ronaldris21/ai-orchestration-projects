import "server-only";
// Links that arrive by email and prove that whoever opens them reads that inbox. Each is a row of better-auth's
// `verification` table that holds a hash of the token, never the token, and works once.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, eq, gt, inArray, lt, sql } from "drizzle-orm";
import type { Executor, Tx } from "@/db/client";
import { verification } from "@/db/schema";

export type LinkPurpose = "reset-password" | "confirm-email";

const MINUTE = 60_000;
export const LINK_TTL_MS: Record<LinkPurpose, number> = { "reset-password": 30 * MINUTE, "confirm-email": 24 * 60 * MINUTE };

const TOKEN_BYTES = 32;
export const LINK_TOKEN_LENGTH = 43;
/** 32 bytes as base64url. Anything else never reaches the database. */
export const isLinkToken = (text: string) => text.length === LINK_TOKEN_LENGTH && /^[\w-]+$/.test(text);
const CLEAR_BATCH = 500;

const identifierOf = (purpose: LinkPurpose, token: string) => `link:${purpose}:${createHash("sha256").update(token).digest("hex")}`;
const works = (purpose: LinkPurpose, token: string) => and(eq(verification.identifier, identifierOf(purpose, token)), gt(verification.expiresAt, sql`now()`));

/** Rows that ran out more than a day ago. One that another request is clearing is skipped, so that two never wait for each other. */
async function clearExpired(tx: Executor): Promise<void> {
  const old = tx
    .select({ id: verification.id })
    .from(verification)
    .where(lt(verification.expiresAt, sql`now() - interval '1 day'`))
    .limit(CLEAR_BATCH)
    .for("update", { skipLocked: true });
  await tx.delete(verification).where(inArray(verification.id, old));
}

/**
 * Makes a link for a person whose account the caller holds (`holdAccount`), and leaves their other links as they are:
 * otherwise a stranger who keeps asking could keep ending the owner's. Only the database's clock decides when a link
 * ends. An email about it takes its own date from LINK_TTL_MS: the outbox checks that one against the app's clock.
 */
export async function issueLink(tx: Executor, purpose: LinkPurpose, userId: string): Promise<{ token: string }> {
  await clearExpired(tx);
  const token = randomBytes(TOKEN_BYTES).toString("base64url");
  const expiresAt = sql`now() + ${`${LINK_TTL_MS[purpose]} milliseconds`}::interval`;
  await tx.insert(verification).values({ id: randomUUID(), identifier: identifierOf(purpose, token), value: userId, expiresAt });
  return { token };
}

/** Looks, and spends nothing: mail scanners open links too. Null for a token that is malformed, unknown, used or expired. */
export async function readLink(db: Executor, purpose: LinkPurpose, token: string): Promise<{ userId: string } | null> {
  if (!isLinkToken(token)) return null;
  const [row] = await db.select({ userId: verification.value }).from(verification).where(works(purpose, token)).limit(1);
  return row ?? null;
}

/** False when the link is gone or expired meanwhile: then the caller changes nothing. Of two callers at once, one gets true. */
export async function spendLink(tx: Tx, purpose: LinkPurpose, token: string, userId: string): Promise<boolean> {
  const spent = await tx
    .delete(verification)
    .where(and(works(purpose, token), eq(verification.value, userId)))
    .returning({ id: verification.id });
  return spent.length > 0;
}

/** Ends every link of a person, whatever it is for. */
export async function endLinks(tx: Tx, userId: string): Promise<void> {
  await tx.delete(verification).where(eq(verification.value, userId));
}
