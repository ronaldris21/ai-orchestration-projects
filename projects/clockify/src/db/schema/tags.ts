// Tags (owner: CLK-12): workspace-wide labels like "meeting" or "bugfix" that cut across projects.
// CLK-13's time_entry_tags points here through (workspace_id, id), so an entry can only carry tags of its own workspace.
import { sql } from "drizzle-orm";
import { pgTable, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { workspaces } from "./workspaces";

const tz = { withTimezone: true } as const;

/** Names are unique per workspace, ignoring case (the `lower(name)` index). Archived tags keep their name reserved. */
export const tags = pgTable(
  "tags",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    archivedAt: timestamp("archived_at", tz),
    createdAt: timestamp("created_at", tz).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", tz)
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex("tags_workspace_name_key").on(t.workspaceId, sql`lower(${t.name})`),
    // Target for a composite FK from tag links, so a link can't pair a tag with another workspace's entry.
    unique("tags_workspace_id_id_key").on(t.workspaceId, t.id),
  ],
);

export type Tag = typeof tags.$inferSelect;
