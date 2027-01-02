// Time entries (owner: CLK-4, per docs/schema-contract.md). A running timer is a row with ended_at null; the partial
// unique index below lets each user have at most one, across all their workspaces. Timestamps are stored to the whole
// second, so duration_seconds is always exactly ended_at - started_at. CLK-13 added project_id (expand only).
import { sql } from "drizzle-orm";
import { boolean, check, foreignKey, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { user } from "./auth";
import { projects } from "./clients-projects";
import { workspaces } from "./workspaces";

const tz = { withTimezone: true } as const;

export const timeEntries = pgTable(
  "time_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
    /** Optional. The FK restricts, so a project that has entries is archived, never deleted. */
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "restrict" }),
    description: text("description").notNull().default(""),
    startedAt: timestamp("started_at", tz).notNull(),
    /** Null while the timer is running. */
    endedAt: timestamp("ended_at", tz),
    /** Set when stopped; always equals ended_at - started_at in whole seconds. */
    durationSeconds: integer("duration_seconds"),
    billable: boolean("billable").notNull().default(false),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", tz).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", tz)
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    // The project is in the entry's own workspace (CLK-135). The one-column key on project_id stays until a contract migration.
    foreignKey({ name: "time_entries_project_fk", columns: [t.workspaceId, t.projectId], foreignColumns: [projects.workspaceId, projects.id] }).onDelete("restrict"),
    index("time_entries_workspace_user_started_idx").on(t.workspaceId, t.userId, t.startedAt.desc()),
    // Reports: workspace-wide started_at ranges (CLK-69). The migration adds INCLUDE (user_id, duration_seconds, billable), which Drizzle can't express.
    index("time_entries_workspace_started_idx").on(t.workspaceId, t.startedAt).concurrently(),
    // Report ranges by project (CLK-13). The migration adds INCLUDE (user_id, duration_seconds, billable), which Drizzle can't express.
    index("time_entries_workspace_project_started_idx").on(t.workspaceId, t.projectId, t.startedAt).concurrently(),
    // Target of time_entry_tags' composite FK: a link can only point at an entry in its own workspace (CLK-135).
    uniqueIndex("time_entries_workspace_id_id_key").on(t.workspaceId, t.id).concurrently(),
    // One running timer per user, enforced by the database (not just by startTimer's lock).
    uniqueIndex("time_entries_one_running_per_user").on(t.userId).where(sql`ended_at is null`),
    check(
      "time_entries_stopped_consistent",
      // Spelled with explicit "is not null" so a half-stopped row can't slip through as a NULL (= passing) check.
      sql`(ended_at is null and duration_seconds is null) or (ended_at is not null and duration_seconds is not null and ended_at > started_at and duration_seconds = extract(epoch from (ended_at - started_at)))`,
    ),
    // Backstops for the server module's limits: no entry over 999 hours, none starting before 2000.
    check("time_entries_duration_max", sql`duration_seconds is null or duration_seconds between 1 and 3596400`),
    check("time_entries_started_at_floor", sql`started_at >= '2000-01-01 00:00:00+00'`),
  ],
);

export type TimeEntry = typeof timeEntries.$inferSelect;
