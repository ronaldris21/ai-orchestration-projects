// CLK-85: a database the app is served from is migrated through migrateDatabase, which also grants the app role and proves
// it. runMigrations alone would leave a new table without its narrower grant, so each file that uses it says why it may.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { PROJECT_ROOT } from "./env";

const ALLOWED: Record<string, string> = {
  "scripts/lib/db.ts": "defines it, and calls it in migrateDatabase and for throwaway databases, which get a run role",
  "scripts/lib/deploy/database.ts": "the rehearsal copy: its servers connect as the owner until CLK-104",
  "scripts/lib/deploy/regression.ts": "the release gate's throwaway database: the release image connects as the owner until CLK-104",
  "scripts/measure-migration.ts": "times migrations on a restored copy that no app connects to",
  "scripts/prove-error-log.ts": "its own rehearsal-named copy: the image connects as the owner until CLK-104",
};

const usesIt = (text: string) => text.split("\n").some((line) => !/^\s*(\/\/|\/?\*)/.test(line) && /\brunMigrations\b/.test(line.replace(/\/\/.*$/, "")));

it("only the listed files use runMigrations; everything else calls migrateDatabase", () => {
  const users = ["scripts", "src"].flatMap((dir) =>
    readdirSync(join(PROJECT_ROOT, dir), { recursive: true, encoding: "utf8" })
      .filter((f) => /\.[cm]?[jt]sx?$/.test(f) && !/\.test\.tsx?$/.test(f))
      .map((f) => `${dir}/${f}`)
      .filter((f) => usesIt(readFileSync(join(PROJECT_ROOT, f), "utf8"))),
  );
  expect(users.filter((f) => !(f in ALLOWED)), "call migrateDatabase instead, or add the file to ALLOWED with its reason").toEqual([]);
  expect(Object.keys(ALLOWED).filter((f) => !users.includes(f)), "no longer uses runMigrations: remove it from ALLOWED").toEqual([]);
});
