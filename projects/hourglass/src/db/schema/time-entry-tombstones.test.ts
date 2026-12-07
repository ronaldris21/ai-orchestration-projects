import { getTableColumns } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { timeEntries } from "./time-entries";
import { timeEntryTombstones } from "./time-entry-tombstones";

// Undo re-inserts a tombstone as a time entry, so a column added to time_entries has to be carried by the tombstone
// too, or it would silently come back as its default after an undo.
const RENAMED: Record<string, string> = { id: "entryId" };
const NOT_CARRIED: Record<string, string> = {
  durationSeconds: "derived from the two times on restore",
  updatedAt: "set to the restore time",
};

describe("time_entry_tombstones mirrors time_entries", () => {
  it("carries every time_entries column with the same type and nullability, except the listed ones", () => {
    const entry: Record<string, AnyPgColumn> = getTableColumns(timeEntries);
    const tombstone: Record<string, AnyPgColumn> = getTableColumns(timeEntryTombstones);
    const missing: string[] = [];
    for (const [key, col] of Object.entries(entry)) {
      if (key in NOT_CARRIED) continue;
      const mirror = tombstone[RENAMED[key] ?? key];
      if (!mirror || mirror.columnType !== col.columnType || mirror.notNull !== col.notNull) missing.push(key);
    }
    expect(missing).toEqual([]);
  });

  it("lists only columns that exist on time_entries", () => {
    const entry = getTableColumns(timeEntries);
    expect(Object.keys({ ...RENAMED, ...NOT_CARRIED }).filter((k) => !(k in entry))).toEqual([]);
  });
});
