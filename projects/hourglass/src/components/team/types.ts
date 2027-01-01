import type { WorkspaceRole } from "@/server/roles";

export type Role = WorkspaceRole;

export const ROLE_LABEL: Record<Role, string> = { owner: "Owner", admin: "Admin", member: "Member" };

export type MemberRow = {
  userId: string;
  name: string;
  /** Worked out on the server: the rule for it is server code. */
  initials: string;
  email: string;
  role: Role;
  isYou: boolean;
  canChangeRole: boolean;
  canRemove: boolean;
  /** Why the viewer gets no controls on this person, when the viewer manages the team. */
  why: string | null;
  /** Pending invites this person sent that still work. They stop working when the person may no longer invite. */
  sentInvites: number;
};

export type InviteRow = {
  id: string;
  email: string;
  role: Role;
  token: string;
  expiresAt: string;
  /** False once the sender may no longer invite: the link is refused until someone keeps the invite. */
  valid: boolean;
  senderName: string | null;
};
