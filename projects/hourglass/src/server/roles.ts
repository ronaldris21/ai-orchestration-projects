import "server-only";
// Pure permission rules for workspace roles. Every team action checks these on the server before touching the DB.
import type { WorkspaceRole } from "@/db/schema";

/** For screens, which lint keeps out of the database folder: a type import of this file is erased. */
export type { WorkspaceRole };

export const ASSIGNABLE_ROLES = ["admin", "member"] as const satisfies readonly WorkspaceRole[];
export type AssignableRole = (typeof ASSIGNABLE_ROLES)[number];

export function isAssignableRole(value: unknown): value is AssignableRole {
  return typeof value === "string" && (ASSIGNABLE_ROLES as readonly string[]).includes(value);
}

/** Owners and admins manage the team (invite, change roles, remove) and the workspace settings. */
export function canManageTeam(role: WorkspaceRole): boolean {
  return role === "owner" || role === "admin";
}

/**
 * Whether someone who holds `senderRole` now may invite with this role. An invite is valid only while this holds for its
 * sender. No role means the sender left the workspace or is unknown.
 */
export function mayInvite(senderRole: WorkspaceRole | null | undefined, role: unknown): boolean {
  return !!senderRole && canManageTeam(senderRole) && isAssignableRole(role);
}

export type MemberChangeError = "forbidden" | "owner_protected" | "invalid_role" | "admin_peer" | "not_found";

export const MEMBER_CHANGE_MESSAGES: Record<MemberChangeError, string> = {
  forbidden: "Only owners and admins can manage the team.",
  owner_protected: "The workspace owner can't be changed or removed.",
  invalid_role: "That role can't be assigned.",
  admin_peer: "Only the owner can change or remove admins.",
  not_found: "Member not found.",
};

export type MemberChange =
  | { kind: "role"; actorId: string; actorRole: WorkspaceRole; targetId: string; targetRole: WorkspaceRole; newRole: unknown }
  | { kind: "remove"; actorId: string; actorRole: WorkspaceRole; targetId: string; targetRole: WorkspaceRole };

/**
 * The first rule a role change or removal breaks, or null when it is allowed. The owner is permanent and nobody can
 * grant ownership. Only the owner acts on admins; an admin acts on members and on themselves (step down, leave).
 * Pure: the server enforces it and the Team page derives its controls from it.
 */
export function memberChangeDenied(change: MemberChange): Exclude<MemberChangeError, "not_found"> | null {
  if (!canManageTeam(change.actorRole)) return "forbidden";
  if (change.targetRole === "owner") return "owner_protected";
  if (change.kind === "role" && !isAssignableRole(change.newRole)) return "invalid_role";
  if (change.actorRole === "admin" && change.targetRole === "admin" && change.targetId !== change.actorId) return "admin_peer";
  return null;
}

export type MemberActions = { changeRole: boolean; remove: boolean; self: boolean };

/** Which controls the actor gets on the target's row. changeRole tests the switch to the other assignable role. */
export function memberActionsFor(actor: { id: string; role: WorkspaceRole }, target: { userId: string; role: WorkspaceRole }): MemberActions {
  const base = { actorId: actor.id, actorRole: actor.role, targetId: target.userId, targetRole: target.role } as const;
  const changeRole = memberChangeDenied({ ...base, kind: "role", newRole: target.role === "admin" ? "member" : "admin" }) === null;
  const remove = memberChangeDenied({ ...base, kind: "remove" }) === null;
  return { changeRole, remove, self: actor.id === target.userId && (changeRole || remove) };
}
