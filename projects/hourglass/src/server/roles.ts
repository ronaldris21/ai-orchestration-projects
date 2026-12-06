import "server-only";
// Pure permission rules for workspace roles. Every team action checks these on the server before touching the DB.
import type { WorkspaceRole } from "@/db/schema";

export const ASSIGNABLE_ROLES = ["admin", "member"] as const satisfies readonly WorkspaceRole[];
export type AssignableRole = (typeof ASSIGNABLE_ROLES)[number];

export function isAssignableRole(value: unknown): value is AssignableRole {
  return typeof value === "string" && (ASSIGNABLE_ROLES as readonly string[]).includes(value);
}

/** Owners and admins manage the team (invite, change roles, remove) and the workspace settings. */
export function canManageTeam(role: WorkspaceRole): boolean {
  return role === "owner" || role === "admin";
}

export type MemberChange =
  | { kind: "role"; actorId: string; actorRole: WorkspaceRole; targetId: string; targetRole: WorkspaceRole; newRole: WorkspaceRole }
  | { kind: "remove"; actorId: string; actorRole: WorkspaceRole; targetId: string; targetRole: WorkspaceRole };

/**
 * Why a role change or removal is not allowed, or null when it is. The owner is permanent (the only owner can never be
 * demoted or removed), nobody can grant ownership, and managers don't act on themselves so they can't lock themselves out.
 */
export function memberChangeDenied(change: MemberChange): string | null {
  if (!canManageTeam(change.actorRole)) return "Only owners and admins can manage the team.";
  if (change.targetRole === "owner") return "The workspace owner can't be changed or removed.";
  if (change.targetId === change.actorId) return "You can't change your own membership.";
  if (change.kind === "role" && !isAssignableRole(change.newRole)) return "That role can't be assigned.";
  return null;
}
