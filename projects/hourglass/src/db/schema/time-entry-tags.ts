// Tags on time entries (owner: CLK-13): which tags an entry carries. The tag and entry FKs are composite with
// workspace_id, so the database itself refuses a link to another workspace's tag or entry. Deleting an entry removes its links; a tag that
// is in use can't be deleted (archive it).
import { foreignKey, index, pgTable, primaryKey, uuid } from "drizzle-orm/pg-core";
import { tags } from "./tags";
import { timeEntries } from "./time-entries";
import { workspaces } from "./workspaces";

export const timeEntryTags = pgTable(
  "time_entry_tags",
  {
    timeEntryId: uuid("time_entry_id")
      .notNull()
      .references(() => timeEntries.id, { onDelete: "cascade" }),
    tagId: uuid("tag_id").notNull(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.timeEntryId, t.tagId] }),
    foreignKey({ name: "time_entry_tags_tag_fk", columns: [t.workspaceId, t.tagId], foreignColumns: [tags.workspaceId, tags.id] }).onDelete("restrict"),
    // The one-column key on time_entry_id stays until a contract migration (CLK-135).
    foreignKey({ name: "time_entry_tags_entry_fk", columns: [t.workspaceId, t.timeEntryId], foreignColumns: [timeEntries.workspaceId, timeEntries.id] }).onDelete("cascade"),
    // Leading tag_id serves the RESTRICT check on a tag delete and tag filters in reports.
    index("time_entry_tags_tag_entry_idx").on(t.tagId, t.timeEntryId),
    // Every new table has an index that leads with workspace_id; here it also serves the workspace delete cascade.
    index("time_entry_tags_workspace_tag_idx").on(t.workspaceId, t.tagId),
  ],
);

export type TimeEntryTag = typeof timeEntryTags.$inferSelect;
