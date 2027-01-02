import "server-only";
// The owner deletes a workspace (CLK-445). One date on its row hides it from everyone at once (`liveWorkspace`), and
// src/server/workspace-purge.ts removes it once that date has passed. Nothing is removed here, so until then the owner
// can restore it, which takes the date away (CLK-446). Threats and tests: docs/security.md, "Deleting a workspace".
import { and, desc, eq, gt, sql } from "drizzle-orm";
import { z } from "zod";
import { endWork, heldIn } from "@/config/workspace-contents";
import { getDb } from "@/db/client";
import { workspaceMembers, workspaces } from "@/db/schema";
import { workspaceDeletedLine, workspaceRestoredLine } from "@/lib/error-log";
import { line } from "@/lib/input";
import { collapseName } from "@/lib/names";
import { switchActiveWorkspace } from "./account";
import type { Context, Session } from "./context";
import { lockMembers } from "./current-role";
import type { TeamContext } from "./members";
import { type Db, liveWorkspace, UUID } from "./workspaces";

/** How long a deleted workspace can be restored, before its data is removed for good. */
export const WORKSPACE_GRACE_DAYS = 14;

export type Held = { count: number; one: string; many: string };
export type WorkspaceContents = { members: number; held: Held[] };

/** What goes with the workspace, for the owner only: null for anyone else. */
export async function workspaceContents(db: Db, ctx: TeamContext): Promise<WorkspaceContents | null> {
  const ws = ctx.workspace.id;
  const [owner] = await db
    .select({ members: db.$count(workspaceMembers, eq(workspaceMembers.workspaceId, ws)) })
    .from(workspaceMembers)
    .where(and(eq(workspaceMembers.workspaceId, ws), eq(workspaceMembers.userId, ctx.user.id), eq(workspaceMembers.role, "owner")));
  return owner ? { members: owner.members, held: await heldIn(db, ws) } : null;
}

/** `workspaceId`: the workspace the page showed, checked against the session's. `name`: as the person typed it. */
export const deleteWorkspaceInput = z.strictObject({ workspaceId: line(36), name: line(80) });
export type DeleteWorkspaceResult = { ok: true } | { ok: false; code: "forbidden" | "conflict" | "name"; error: string };

const refuse = (code: "forbidden" | "conflict" | "name", error: string): DeleteWorkspaceResult => ({ ok: false, code, error });
const FORBIDDEN = refuse("forbidden", "Only the owner can delete a workspace.");
const WRONG_NAME = refuse("name", "That is not the workspace's name.");

const toLog = (text: string) => void process.stderr.write(`${text}\n`);
const logged = (workspaceId: string) => ({ workspaceId, now: new Date(), app: { version: process.env.APP_VERSION ?? "unknown", env: process.env.APP_ENV ?? "unknown" } });

/** Marks the workspace as deleted. The role and the name that count are the ones found once its row is locked. */
export async function deleteWorkspace(db: Db, ctx: TeamContext, input: z.infer<typeof deleteWorkspaceInput>, write = toLog): Promise<DeleteWorkspaceResult> {
  const workspaceId = ctx.workspace.id;
  const result = await db.transaction(async (tx) => {
    // NO KEY UPDATE, so the foreign-key check of a new row in the workspace never waits for this, nor this for it.
    const [workspace] = await tx.select({ name: workspaces.name }).from(workspaces).where(and(eq(workspaces.id, workspaceId), liveWorkspace())).for("no key update");
    if (!workspace) return FORBIDDEN;
    const held = (await lockMembers(tx, workspaceId, [ctx.user.id], "share")).get(ctx.user.id);
    if (held !== "owner") return FORBIDDEN;
    if (input.workspaceId !== workspaceId) return refuse("conflict", `You're now in ${workspace.name}, so nothing was deleted. Reload the page.`);
    if (collapseName(input.name) !== collapseName(workspace.name)) return WRONG_NAME;
    await endWork(tx, workspaceId);
    await tx.update(workspaces).set({ purgeAt: sql`now() + make_interval(days => ${WORKSPACE_GRACE_DAYS}::int)` }).where(eq(workspaces.id, workspaceId));
    return { ok: true } as const;
  });
  if (result.ok) write(workspaceDeletedLine(logged(workspaceId)));
  return result;
}

export const getWorkspaceContents = (ctx: Context) => workspaceContents(getDb(), ctx);

/** For an action, with what the browser sent. */
export async function deleteCurrentWorkspace(ctx: Context, raw: unknown): Promise<DeleteWorkspaceResult> {
  const input = deleteWorkspaceInput.safeParse(raw);
  return input.success ? deleteWorkspace(getDb(), ctx, input.data) : WRONG_NAME;
}

/** Its date is still ahead. The purge needs it in the past, so a workspace is never both. The clock is the time of the statement, not of the transaction's start. */
const restorable = () => gt(workspaces.purgeAt, sql`clock_timestamp()`);

export type DeletedWorkspace = { id: string; name: string; purgeAt: Date };

/** The deleted workspaces that the signed-in person owns and can still restore, the last deleted first. */
export async function listDeletedWorkspaces(s: Pick<Session, "user">): Promise<DeletedWorkspace[]> {
  const rows = await getDb()
    .select({ id: workspaces.id, name: workspaces.name, purgeAt: workspaces.purgeAt })
    .from(workspaceMembers)
    .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
    .where(and(eq(workspaceMembers.userId, s.user.id), eq(workspaceMembers.role, "owner"), restorable()))
    .orderBy(desc(workspaces.purgeAt), workspaces.name);
  return rows.flatMap(({ purgeAt, ...w }) => (purgeAt ? [{ ...w, purgeAt }] : []));
}

/** "live": it was not deleted, or is restored already. Null: refused, and nothing changed. */
async function takeDateAway(db: Db, userId: string, workspaceId: string): Promise<"restored" | "live" | null> {
  return db.transaction(async (tx) => {
    const [workspace] = await tx.select({ purgeAt: workspaces.purgeAt }).from(workspaces).where(eq(workspaces.id, workspaceId)).for("no key update");
    if (!workspace) return null;
    if ((await lockMembers(tx, workspaceId, [userId], "share")).get(userId) !== "owner") return null;
    if (!workspace.purgeAt) return "live";
    // A statement of its own, once the row is ours: the wait for it may have been a purge batch, and a condition that
    // was read before a wait is not read again after one that only locked the row.
    const restored = await tx.update(workspaces).set({ purgeAt: null }).where(and(eq(workspaces.id, workspaceId), restorable())).returning({ id: workspaces.id });
    return restored.length > 0 ? "restored" : null;
  });
}

export type RestoreWorkspaceResult = { ok: true } | { ok: false; error: string };
/** The same for every refusal, so that it says nothing about a workspace that isn't the caller's. */
const CANT_RESTORE: RestoreWorkspaceResult = { ok: false, error: "This workspace can't be restored anymore." };

/** Brings a deleted workspace back as it was and opens it. Only for its owner, and only before its date. */
export async function restoreWorkspace(s: Session, workspaceId: string, write = toLog): Promise<RestoreWorkspaceResult> {
  if (!UUID.test(workspaceId)) return CANT_RESTORE;
  const found = await takeDateAway(getDb(), s.user.id, workspaceId);
  if (!found) return CANT_RESTORE;
  if (found === "restored") write(workspaceRestoredLine(logged(workspaceId)));
  return (await switchActiveWorkspace(s, workspaceId)) ? { ok: true } : CANT_RESTORE;
}
