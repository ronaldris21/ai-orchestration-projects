// Generic seeding helpers: accounts the way better-auth stores them, and a workspace with its members.
// Nothing here knows what a product tracks, so another product can reuse it.
import { randomBytes } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { account, user, workspaceMembers, type WorkspaceRole } from "@/db/schema";
import { createWorkspace, type Db } from "@/server/workspaces";
import { CREDENTIAL_ID_SUFFIX } from "./ids";

export type SeedAccount = { id: string; name: string; email: string; timezone: string; createdAt: Date; passwordHash: string };
export type SeedMember = { userId: string; role: WorkspaceRole; createdAt: Date };

export { hashPassword };

/** A hash of a secret nobody holds: the account exists and has a credential row, but no one can sign in to it. */
export function unusablePasswordHash(): Promise<string> {
  return hashPassword(randomBytes(32).toString("hex"));
}

/** A `user` row plus the `account` row (provider `credential`, account id = user id) that better-auth signs in with. */
export async function insertAccounts(db: Db, accounts: readonly SeedAccount[]): Promise<void> {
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

/** Creates the workspace through the app's own `createWorkspace` (owner = `ownerId`), then adds everyone else. Returns its id. */
export async function createWorkspaceWithMembers(db: Db, input: { name: string; ownerId: string; others: readonly SeedMember[] }): Promise<string> {
  const workspaceId = await createWorkspace(db, input.ownerId, input.name);
  if (input.others.length > 0) {
    await db.insert(workspaceMembers).values(input.others.map((m) => ({ workspaceId, userId: m.userId, role: m.role, createdAt: m.createdAt })));
  }
  return workspaceId;
}
