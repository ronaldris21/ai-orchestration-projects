// Undo records for deleted time entries (owner: CLK-128). deleteEntry writes one row per delete event; its id is the undo
// token that restoreEntry consumes. The columns mirror time_entries (a unit test fails when they drift), so a restore
// re-inserts what the server stored and never anything the client sent. A row can be redeemed for
// UNDO_WINDOW_SECONDS, once. deleteEntry purges the workspace's expired rows, so one can linger until that workspace
// deletes again (a scheduled purge is a follow-up).
import { boolean, index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { user } from "./auth";
import { workspaces } from "./workspaces";

const tz = { withTimezone: true } as const;
const cascadingUser = (column: string) => text(column).notNull().references(() => user.id, { onDelete: "cascade" });

export const timeEntryTombstones = pgTable(
  "time_entry_tombstones",
  {
    /** The undo token. */
    id: uuid("id").primaryKey().defaultRandom(),
    /** The deleted time_entries.id, re-used on restore. No FK: the row is gone. */
    entryId: uuid("entry_id").notNull(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    /** The entry's owner. */
    userId: cascadingUser("user_id"),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    /** No FK on purpose: a RESTRICT would block deleting the project during the window. Restore re-checks it. */
    projectId: uuid("project_id"),
    description: text("description").notNull(),
    startedAt: timestamp("started_at", tz).notNull(),
    /** Null when the entry was running. */
    endedAt: timestamp("ended_at", tz),
    billable: boolean("billable").notNull(),
    createdAt: timestamp("created_at", tz).notNull(),
    tagIds: uuid("tag_ids").array().notNull().default([]),
    /** The only user who may restore it. */
    deletedBy: cascadingUser("deleted_by"),
    deletedAt: timestamp("deleted_at", tz).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", tz).notNull(),
  },
  (t) => [index("time_entry_tombstones_workspace_expires_idx").on(t.workspaceId, t.expiresAt)],
);

export type TimeEntryTombstone = typeof timeEntryTombstones.$inferSelect;
