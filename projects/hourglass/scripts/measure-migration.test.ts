// CLK-69: the production-copy measurement. Its choice of backup is pure; the rest handles a copy of customer data, so a
// source check pins what the script must never touch.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { newestBackup, tablesFrom } from "./measure-migration";

describe("newestBackup", () => {
  it("takes the latest backup by timestamp, whatever the listing order", () => {
    const names = ["prod-20261205T101500Z-abcdef1234567.dump", "prod-20261206T090000Z-1234567abcdef.dump", "prod-20261204T230000Z-0123456abcdef.dump"];
    expect(newestBackup(names)).toBe("prod-20261206T090000Z-1234567abcdef.dump");
  });

  it("ignores files that are not backups", () => {
    expect(newestBackup(["notes.txt", "prod-20261205T101500Z-abcdef1.dump", "prod-20261207T000000Z-abcdef1.dump.partial", ".DS_Store"])).toBe("prod-20261205T101500Z-abcdef1.dump");
  });

  it("returns null for an empty list or names that do not match", () => {
    expect(newestBackup([])).toBeNull();
    expect(newestBackup(["notes.txt", "prod-latest.dump"])).toBeNull();
  });
});

describe("measure-migration source", () => {
  const source = readFileSync(join(import.meta.dirname, "measure-migration.ts"), "utf8");

  it.each(["productionDb", "backupProduction", "backupsToPrune"])("never mentions %s", (name) => {
    expect(source).not.toContain(name);
  });
});

describe("tablesFrom", () => {
  it("defaults to time_entries and collects every --table", () => {
    expect(tablesFrom([])).toEqual(["time_entries"]);
    expect(tablesFrom(["--table", "clients", "--table", "projects"])).toEqual(["clients", "projects"]);
  });

  it.each([[["--table=clients"]], [["--tabel", "clients"]], [["--table"]], [["--table", "Clients;drop"]], [["clients"]]])("refuses %j instead of measuring the default", (args) => {
    expect(() => tablesFrom(args)).toThrow(/usage/);
  });
});
