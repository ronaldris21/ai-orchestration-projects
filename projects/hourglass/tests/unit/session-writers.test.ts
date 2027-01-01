import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The guard that refuses a session (src/server/auth.ts, databaseHooks.session) only sees sessions better-auth creates.
// A direct insert skips it, so the one allowed is the password change, whose caller already has a session.
const root = join(import.meta.dirname, "../..");
const HOME = "src/server/auth-password.ts";

const WRITERS: Record<string, RegExp> = {
  "Drizzle insert into session": /\.insert\(\s*(?:schema\.)?session\s*\)/,
  "SQL insert into session": /\binsert\s+into\s+(?:"?public"?\.)?"?session"?[\s(]/i,
  "SQL insert into an interpolated session": /\binsert\s+into\s+\$\{(?:schema\.)?session\}/i,
};

const writersIn = (code: string) => Object.keys(WRITERS).filter((name) => WRITERS[name]!.test(code));

function sources(dir: string): string[] {
  return readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
    .filter((f) => /\.(?:tsx?|mts|mjs|js|sh|sql)$/.test(f) && !/\.test\.tsx?$/.test(f))
    .map((f) => `${dir}/${f}`);
}

describe("sessions are created through better-auth", () => {
  it.each([
    ["Drizzle insert into session", "await tx\n  .insert(session)\n  .values(row)"],
    ["Drizzle insert into session", "db.insert(schema.session)"],
    ["SQL insert into session", 'sql`INSERT INTO "session" (id) values (${id})`'],
    ["SQL insert into session", "insert into session(id) values ($1)"],
    ["SQL insert into an interpolated session", "sql`insert into ${session} (id) values (${id})`"],
  ])("recognizes a %s", (name, code) => {
    expect(writersIn(code)).toEqual([name]);
  });

  it(`only ${HOME} inserts one itself`, () => {
    const found = [...sources("src"), ...sources("scripts")].flatMap((f) => writersIn(readFileSync(join(root, f), "utf8")).map((name) => `${f}: ${name}`));
    expect(found, "a session inserted here skips the email confirmation guard: create it through better-auth").toEqual([`${HOME}: Drizzle insert into session`]);
  });
});
