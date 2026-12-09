import { describe, expect, it } from "vitest";
import { compareJournals, compareJournalToFiles, describeProblem, migrationNumber, primaryKeyFromSnapshot, type Journal, type JournalEntry } from "./migrations";

function entry(idx: number, tag: string, when = 1_000 + idx): JournalEntry {
  return { idx, version: "7", when, tag, breakpoints: true };
}
function journal(...entries: JournalEntry[]): Journal {
  return { version: "7", dialect: "postgresql", entries };
}

const main = journal(entry(0, "0000_init"), entry(1, "0001_auth"));

describe("compareJournals", () => {
  it("passes an append-only extension and reports what it adds", () => {
    const branch = journal(...main.entries, entry(2, "0002_clients"));
    expect(compareJournals(main, branch)).toEqual({ added: [entry(2, "0002_clients")], problems: [] });
  });

  it("passes an identical journal and one ahead of an empty base", () => {
    expect(compareJournals(main, main).problems).toEqual([]);
    expect(compareJournals(journal(), main)).toEqual({ added: main.entries, problems: [] });
  });

  it("fails when a base entry changed", () => {
    const branch = journal(entry(0, "0000_init"), entry(1, "0001_auth", 999));
    expect(compareJournals(main, branch).problems).toEqual([{ kind: "changed", tag: "0001_auth" }]);
  });

  it("fails when a base entry moved", () => {
    const branch = journal(entry(1, "0001_auth"), entry(0, "0000_init"));
    expect(compareJournals(main, branch).problems).toContainEqual({ kind: "changed", tag: "0000_init" });
  });

  it("fails when a base entry was removed", () => {
    const branch = journal(entry(0, "0000_init"), entry(2, "0002_clients"));
    expect(compareJournals(main, branch).problems).toEqual([{ kind: "removed", tag: "0001_auth" }]);
  });

  it("fails on a duplicate idx", () => {
    const branch = journal(...main.entries, entry(2, "0002_clients"), entry(2, "0003_tags"));
    expect(compareJournals(main, branch).problems).toEqual([{ kind: "duplicate-idx", idx: 2, tags: ["0002_clients", "0003_tags"] }]);
  });

  it("fails when a new entry reuses a migration number that main already has", () => {
    const base = journal(...main.entries, entry(2, "0002_clients"));
    const branch = journal(...main.entries, entry(2, "0002_time_entries"));
    const { problems } = compareJournals(base, branch);
    expect(problems).toContainEqual({ kind: "removed", tag: "0002_clients" });
    expect(problems).toContainEqual({ kind: "clash", tag: "0002_time_entries", otherTag: "0002_clients" });
  });

  it("fails when two branches' 0002s are both kept after a merge (CLK-4 onto CLK-5)", () => {
    const branch = journal(...main.entries, entry(2, "0002_clients"), entry(2, "0002_time_entries"));
    const { problems } = compareJournals(main, branch);
    expect(problems).toContainEqual({ kind: "duplicate-idx", idx: 2, tags: ["0002_clients", "0002_time_entries"] });
    expect(problems).toContainEqual({ kind: "clash", tag: "0002_time_entries", otherTag: "0002_clients" });
  });
});

describe("compareJournals with a fork point (the branch left dev before dev gained entries)", () => {
  const fork = main;
  const dev = journal(...main.entries, entry(2, "0002_tags"));

  it("passes a branch that is behind dev but adds no migrations", () => {
    expect(compareJournals(dev, main, fork)).toEqual({ added: [], problems: [] });
  });

  it("fails a branch that is behind dev and adds its own migration", () => {
    const branch = journal(...main.entries, entry(2, "0002_clients"));
    expect(compareJournals(dev, branch, fork).problems).toEqual([
      { kind: "clash", tag: "0002_clients", otherTag: "0002_tags" },
      { kind: "behind", tags: ["0002_tags"], own: ["0002_clients"] },
    ]);
  });

  it("still fails an entry the branch deleted after forking", () => {
    expect(compareJournals(dev, journal(entry(0, "0000_init")), fork).problems).toEqual([{ kind: "removed", tag: "0001_auth" }]);
  });
});

describe("compareJournalToFiles", () => {
  const files = ["0000_init.sql", "0001_auth.sql", "meta/0000_snapshot.json", "meta/0001_snapshot.json", "meta/_journal.json"];

  it("passes when every entry has its SQL file and snapshot and every SQL file has an entry", () => {
    expect(compareJournalToFiles(main, files)).toEqual([]);
  });

  it("fails on a SQL file with no journal entry", () => {
    expect(compareJournalToFiles(main, [...files, "0002_orphan.sql"])).toEqual([{ kind: "orphan-sql", file: "0002_orphan.sql" }]);
  });

  it("fails on a journal entry whose SQL file or snapshot is missing", () => {
    expect(compareJournalToFiles(main, files.filter((f) => f !== "0001_auth.sql" && f !== "meta/0001_snapshot.json"))).toEqual([
      { kind: "missing-file", tag: "0001_auth", file: "0001_auth.sql" },
      { kind: "missing-file", tag: "0001_auth", file: "meta/0001_snapshot.json" },
    ]);
  });

  it("fails when idx doesn't match the position or numbers don't increase", () => {
    const swapped = journal(entry(0, "0001_auth"), entry(1, "0000_init"));
    expect(compareJournalToFiles(swapped, files)).toEqual([{ kind: "out-of-order", tag: "0000_init", position: 1 }]);
    expect(compareJournalToFiles(journal(entry(0, "0000_init"), entry(3, "0001_auth")), files)).toEqual([
      { kind: "out-of-order", tag: "0001_auth", position: 1 },
    ]);
  });
});

describe("describeProblem", () => {
  it("names the tags involved and ends with the fix", () => {
    expect(describeProblem({ kind: "clash", tag: "0002_b", otherTag: "0002_a" }, "origin/dev")).toBe(
      "0002_b reuses migration number 0002, which 0002_a already has on origin/dev; run `pnpm db:rebase-migration`",
    );
    expect(describeProblem({ kind: "deployed-edit", tag: "0000_init", file: "0000_init.sql", deleted: false }, "origin/dev")).toBe(
      "migration 0000_init is deployed (on origin/main) but drizzle/0000_init.sql was edited; restore it with `git checkout origin/main -- drizzle/0000_init.sql` and add a new migration instead",
    );
  });
});

describe("migrationNumber", () => {
  it("is the tag's numeric prefix", () => {
    expect(migrationNumber("0012_time_entries")).toBe("0012");
  });
});

describe("primaryKeyFromSnapshot", () => {
  const snapshot = {
    version: "7",
    tables: {
      "public.projects": { columns: { id: { primaryKey: true, notNull: true }, workspace_id: { primaryKey: false } }, compositePrimaryKeys: {} },
      "public.time_entry_tags": {
        columns: { time_entry_id: { primaryKey: false }, tag_id: { primaryKey: false } },
        compositePrimaryKeys: { time_entry_tags_time_entry_id_tag_id_pk: { name: "time_entry_tags_time_entry_id_tag_id_pk", columns: ["time_entry_id", "tag_id"] } },
      },
      "public.nopk": { columns: { a: { primaryKey: false } }, compositePrimaryKeys: {} },
      "other.projects": { columns: { uid: { primaryKey: true } } },
    },
  };

  it("gives a single-column and a composite primary key", () => {
    expect(primaryKeyFromSnapshot(snapshot, "projects")).toEqual(["id"]);
    expect(primaryKeyFromSnapshot(snapshot, "time_entry_tags")).toEqual(["time_entry_id", "tag_id"]);
  });

  it.each([
    ["a missing table", snapshot, "ghost"],
    ["a table without a primary key", snapshot, "nopk"],
    ["null", null, "projects"],
    ["a string", "garbage", "projects"],
    ["an object without tables", {}, "projects"],
  ])("gives null for %s", (_name, input, table) => {
    expect(primaryKeyFromSnapshot(input, table)).toBeNull();
  });
});
