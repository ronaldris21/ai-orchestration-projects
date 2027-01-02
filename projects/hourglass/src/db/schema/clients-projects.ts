import { sql } from "drizzle-orm";
import { boolean, check, foreignKey, index, pgTable, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { workspaces } from "./workspaces";

const timestamps = {
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

/** Who a workspace tracks time for. Names are unique per workspace, ignoring case. */
export const clients = pgTable(
  "clients",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("clients_workspace_name_key").on(t.workspaceId, sql`lower(${t.name})`),
    // Target of projects' composite FK: a project can only point at a client in its own workspace.
    unique("clients_workspace_id_id_key").on(t.workspaceId, t.id),
  ],
);

/**
 * A bucket of work, optionally under a client. Names are unique per workspace + client, ignoring case; projects
 * without a client share one namespace (the coalesce maps a null client to the nil uuid).
 */
export const projects = pgTable(
  "projects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    clientId: uuid("client_id"),
    name: text("name").notNull(),
    color: text("color").notNull(),
    billableByDefault: boolean("billable_by_default").notNull().default(true),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: "projects_client_fk",
      columns: [t.workspaceId, t.clientId],
      foreignColumns: [clients.workspaceId, clients.id],
    }),
    uniqueIndex("projects_workspace_client_name_key").on(
      t.workspaceId,
      sql`coalesce(${t.clientId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      sql`lower(${t.name})`,
    ),
    index("projects_client_idx").on(t.clientId),
    // Target of time_entries' composite FK: an entry can only point at a project in its own workspace (CLK-135).
    uniqueIndex("projects_workspace_id_id_key").on(t.workspaceId, t.id).concurrently(),
    check("projects_color_hex", sql`${t.color} ~ '^#[0-9a-f]{6}$'`),
  ],
);

export type Client = typeof clients.$inferSelect;
export type Project = typeof projects.$inferSelect;
