// Generic seeding helpers: accounts the way better-auth stores them, and a workspace with its members.
// Nothing here knows what a product tracks, so another product can reuse it.
import { randomBytes } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { account, user, workspaceMembers, workspaces, type WorkspaceRole } from "@/db/schema";
import type { Db } from "@/server/workspaces";
import { CREDENTIAL_ID_SUFFIX } from "./ids";

/** Anything that can insert: the database or a transaction on it. */
export type Writer = Pick<Db, "insert">;
export type SeedAccount = { id: string; name: string; email: string; timezone: string; createdAt: Date; passwordHash: string };
export type SeedMember = { userId: string; role: WorkspaceRole; createdAt: Date };

export { hashPassword };

/** A hash of a secret nobody holds: the account exists and has a credential row, but no one can sign in to it. */
export function unusablePasswordHash(): Promise<string> {
  return hashPassword(randomBytes(32).toString("hex"));
}

/** A `user` row plus the `account` row (provider `credential`, account id = user id) that better-auth signs in with. */
export async function insertAccounts(db: Writer, accounts: readonly SeedAccount[]): Promise<void> {
  if (accounts.length === 0) return;
  await db.insert(user).values(
    accounts.map((a) => ({ id: a.id, name: a.name, email: a.email, emailVerified: true, timezone: a.timezone, createdAt: a.createdAt, updatedAt: a.createdAt })),
  );
  await db.insert(account).values(
    accounts.map((a) => ({
      id: `${a.id}${CREDENTIAL_ID_SUFFIX}`,
      accountId: a.id,
      providerId: "credential",
      userId: a.id,
      password: a.passwordHash,
      createdAt: a.createdAt,
      updatedAt: a.createdAt,
    })),
  );
}

/** Inserts the workspace with the given id, then every member (the owner included). */
export async function createWorkspaceWithMembers(db: Writer, input: { id: string; name: string; createdAt: Date; members: readonly SeedMember[] }): Promise<void> {
  await db.insert(workspaces).values({ id: input.id, name: input.name, createdAt: input.createdAt });
  await db.insert(workspaceMembers).values(input.members.map((m) => ({ workspaceId: input.id, userId: m.userId, role: m.role, createdAt: m.createdAt })));
}
