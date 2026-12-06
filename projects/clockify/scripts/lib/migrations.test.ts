import { describe, expect, it } from "vitest";
import { compareJournals, describeProblem, migrationNumber, type Journal, type JournalEntry } from "./migrations";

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

describe("describeProblem", () => {
  it("names the tags involved", () => {
    expect(describeProblem({ kind: "clash", tag: "0002_b", otherTag: "0002_a" }, "origin/main")).toBe(
      "0002_b reuses migration number 0002, which 0002_a already has",
    );
    expect(describeProblem({ kind: "removed", tag: "0001_auth" }, "origin/main")).toContain("is on origin/main");
  });
});

describe("migrationNumber", () => {
  it("is the tag's numeric prefix", () => {
    expect(migrationNumber("0012_time_entries")).toBe("0012");
  });
});
