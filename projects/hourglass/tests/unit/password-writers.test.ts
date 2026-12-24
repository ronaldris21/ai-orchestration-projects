import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "../..");
const HOME = "src/server/auth-password.ts";
const REVIEWED_BETTER_AUTH = "1.7.29";

const WRITERS: Record<string, RegExp> = {
  "Drizzle update of account": /\.update\(\s*(?:schema\.)?account\s*\)/,
  "Drizzle upsert of account": /\.insert\(\s*(?:schema\.)?account\s*\)(?:(?!;).)*\.onConflictDoUpdate\(/s,
  "SQL update of account": /\bupdate\s+(?:only\s+)?(?:"?public"?\.)?"?account"?\s+(?:as\s+\w+\s+)?set\b/i,
  "SQL update of an interpolated account": /\bupdate\s+\$\{(?:schema\.)?account\}/i,
  "better-auth password call": /\.\s*(?:setPassword|resetPassword|updatePassword|updateAccount|changePassword)\s*\(/,
};

const writersIn = (code: string) => Object.keys(WRITERS).filter((name) => WRITERS[name]!.test(code));

function sources(dir: string): string[] {
  return readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
    .filter((f) => /\.(?:tsx?|mts|mjs|js|sh|sql)$/.test(f) && !/\.test\.tsx?$/.test(f))
    .map((f) => `${dir}/${f}`);
}

describe("stored passwords have one update path", () => {
  it.each([
    ["Drizzle update of account", "await db.update(account).set({ password })"],
    ["Drizzle update of account", "tx.update(schema.account)"],
    ["Drizzle upsert of account", "db.insert(account)\n  .values(row)\n  .onConflictDoUpdate({ target: account.id })"],
    ["SQL update of account", 'sql`UPDATE "account" SET password = ${hash}`'],
    ["SQL update of account", "update account set password = $1"],
    ["SQL update of an interpolated account", "sql`update ${account} set password = ${hash}`"],
    ["better-auth password call", "getAuth().api.setPassword({ body })"],
    ["better-auth password call", "ctx.context.internalAdapter.updateAccount(id, { password })"],
  ])("recognizes a %s", (name, code) => {
    expect(writersIn(code)).toEqual([name]);
  });

  it(`only ${HOME} updates one`, () => {
    const found = [...sources("src"), ...sources("scripts")].flatMap((f) => writersIn(readFileSync(join(root, f), "utf8")).map((name) => `${f}: ${name}`));
    expect(found, `change a stored password through ${HOME}`).toEqual([`${HOME}: Drizzle update of account`]);
  });
});

it("better-auth is the version the password change endpoint was reviewed against", () => {
  const { version } = JSON.parse(readFileSync(join(root, "node_modules/better-auth/package.json"), "utf8")) as { version: string };
  expect(
    version,
    `${HOME} replaces better-auth's changePassword. Compare changePassword, createSession and setSessionCookie in this version with ${REVIEWED_BETTER_AUTH}, port what changed, then update REVIEWED_BETTER_AUTH`,
  ).toBe(REVIEWED_BETTER_AUTH);
});
