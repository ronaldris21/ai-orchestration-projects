import type { TeamContext } from "@/server/members";

export type WorkspaceRole = TeamContext["role"];

export const ROLE_LABEL: Record<WorkspaceRole, string> = { owner: "Owner", admin: "Admin", member: "Member" };
export const ROLE_BADGE = { owner: "primary", admin: "accent", member: "neutral" } as const;
export const ROLE_HELP = {
  member: "Tracks their own time.",
  admin: "Also manages clients, projects, tags and the team.",
} as const;
