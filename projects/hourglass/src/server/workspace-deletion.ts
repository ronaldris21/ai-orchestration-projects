import "server-only";
// The owner deletes a workspace (CLK-445). One date on its row hides it from everyone at once (`liveWorkspace`), and
// src/server/workspace-purge.ts removes it once that date has passed. Nothing is removed here, so that CLK-446 can
// bring it back until then by taking the date away. Threats and tests: docs/security.md, "Deleting a workspace".
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { endWork, heldIn } from "@/config/workspace-contents";
import { getDb } from "@/db/client";
import { workspaceMembers, workspaces } from "@/db/schema";
import { workspaceDeletedLine } from "@/lib/error-log";
import { line } from "@/lib/input";
import { collapseName } from "@/lib/names";
import type { Context } from "./context";
import { lockMembers } from "./current-role";
import type { TeamContext } from "./members";
import { type Db, liveWorkspace } from "./workspaces";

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
  if (result.ok) write(workspaceDeletedLine({ workspaceId, now: new Date(), app: { version: process.env.APP_VERSION ?? "unknown", env: process.env.APP_ENV ?? "unknown" } }));
  return result;
}

export const getWorkspaceContents = (ctx: Context) => workspaceContents(getDb(), ctx);

/** For an action, with what the browser sent. */
export async function deleteCurrentWorkspace(ctx: Context, raw: unknown): Promise<DeleteWorkspaceResult> {
  const input = deleteWorkspaceInput.safeParse(raw);
  return input.success ? deleteWorkspace(getDb(), ctx, input.data) : WRONG_NAME;
}
