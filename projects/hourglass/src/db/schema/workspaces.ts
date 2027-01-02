// Workspaces, memberships and invites (owner: CLK-3). A workspace is the tenant: every customer-data table carries
// workspace_id, and server code gets the caller's workspace only from src/server/context.ts.
import { index, pgEnum, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { workspaceColumns } from "../product-columns";
import { user } from "./auth";

const tz = { withTimezone: true } as const;

export const workspaceRole = pgEnum("workspace_role", ["owner", "admin", "member"]);
export type WorkspaceRole = (typeof workspaceRole.enumValues)[number];

export const workspaces = pgTable("workspaces", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  ...workspaceColumns,
  createdAt: timestamp("created_at", tz).notNull().defaultNow(),
  /** Set: deleted, hidden from everyone at once. Once it has passed, src/server/workspace-purge.ts removes the workspace and its rows. */
  purgeAt: timestamp("purge_at", tz),
});

export const workspaceMembers = pgTable(
  "workspace_members",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: workspaceRole("role").notNull().default("member"),
    createdAt: timestamp("created_at", tz).notNull().defaultNow(),
  },
  (t) => [unique("workspace_members_workspace_user_key").on(t.workspaceId, t.userId), index("workspace_members_user_id_idx").on(t.userId)],
);

/** A pending invitation. The token is the secret in the invite link; it is single-use (accepted_at). */
export const workspaceInvites = pgTable(
  "workspace_invites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: workspaceRole("role").notNull().default("member"),
    token: text("token").notNull().unique(),
    invitedBy: text("invited_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", tz).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", tz).notNull(),
    acceptedAt: timestamp("accepted_at", tz),
  },
  (t) => [index("workspace_invites_workspace_id_idx").on(t.workspaceId)],
);
