export type Role = "owner" | "admin" | "member";

export const ROLE_LABEL: Record<Role, string> = { owner: "Owner", admin: "Admin", member: "Member" };

export type MemberRow = {
  userId: string;
  name: string;
  email: string;
  role: Role;
  isYou: boolean;
  canChangeRole: boolean;
  canRemove: boolean;
  /** Why the viewer gets no controls on this person, when the viewer manages the team. */
  why: string | null;
};

export type InviteRow = { id: string; email: string; role: Role; token: string; expiresAt: string };
