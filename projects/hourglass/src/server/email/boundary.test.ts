import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The next product takes this folder as it is (README.md), so it may know nothing about this one, and the rest of the
// app may reach it only through its index.
const root = process.cwd();
const FOLDER = "src/server/email/";
const isCode = (f: string) => /\.[mc]?[jt]sx?$/.test(f);
const isTest = (f: string) => /\.(test|spec)\.[jt]sx?$/.test(f);
const under = (dir: string) => (existsSync(join(root, dir)) ? readdirSync(join(root, dir), { recursive: true, encoding: "utf8" }).filter(isCode).map((f) => join(dir, f)) : []);
const read = (f: string) => readFileSync(join(root, f), "utf8");

const own = under(FOLDER).filter((f) => !isTest(f));
const outside = ["src", "scripts", "tests"].flatMap(under).filter((f) => !f.startsWith(FOLDER));

/** What follows `from`, `import`, `import(`, `require(`. A call whose argument is not a plain string gives `<computed>`. */
function importsOf(code: string): string[] {
  const named = [...code.matchAll(/\b(?:from|import|require)\s*\(?\s*(["'`])([^"'`\n]*)\1/g)].map((m) => m[2] ?? "");
  const computed = [...code.matchAll(/\b(?:import|require)\s*\(\s*(?!["'`\s])/g)].map(() => "<computed>");
  return [...named, ...computed];
}
const ALLOWED = /^(server-only|node:(?!process$)[\w/]+|drizzle-orm(\/[\w-]+)*|zod|@\/db\/schema\/email-outbox|\.\/[\w-]+)$/;
const foreignImports = (code: string) => importsOf(code).filter((i) => !ALLOWED.test(i));
const PRODUCT_WORD = /hourglass|clockify|timer|tracker|billable|workspace|invite|password/i;
const READS_ENV = /\bprocess\s*\??\.\s*env\b|\bprocess\s*(\?\.)?\s*\[|=\s*process\b/;
const DEEP_IMPORT = /\bserver\/email\/|^(\.\/|(\.\.\/)+)email\/|^@\/server\/email\./;
const deepImports = (code: string) => importsOf(code).filter((i) => DEEP_IMPORT.test(i));
const TABLE = /\bemailOutbox\b|\bemail_outbox\b/;

describe("the email folder knows nothing about the product", () => {
  it("finds the files it guards", () => {
    expect(own).toEqual(expect.arrayContaining(["message", "settings", "seal", "sender", "outbox", "worker", "index"].map((f) => `${FOLDER}${f}.ts`)));
    expect(outside.length).toBeGreaterThan(200);
  });

  it.each(own)("%s", (file) => {
    const code = read(file);
    expect(foreignImports(code)).toEqual([]);
    expect(code).not.toMatch(PRODUCT_WORD);
    expect(code).not.toMatch(READS_ENV);
  });
});

describe("the rest of the app", () => {
  it("imports only the index", () => {
    expect(outside.filter((f) => deepImports(read(f)).length > 0)).toEqual([]);
  });

  it("never names the table", () => {
    const named = [...outside, ...own].filter((f) => !isTest(f) && !f.startsWith("src/db/schema/") && f !== `${FOLDER}outbox.ts`);
    expect(named.filter((f) => TABLE.test(read(f)))).toEqual([]);
  });
});

describe("the scans see what they should", () => {
  it.each([
    'import { a } from "@/server/auth";',
    'import { a } from "@/lib/error-log";',
    'import { db } from "@/db/client";',
    'import { a } from "@/db/schema";',
    'import { a } from "../auth";',
    'import { a } from "./../auth";',
    'export * from "@/config/navigation";',
    'import "better-auth";',
    'import { env } from "node:process";',
    'const a = await import("@/server/auth");',
    "const a = await import(`@/server/${name}`);",
    "const a = await import(name);",
    "const a = require('next/server');",
    "const a = require(name);",
    'import {\n  a,\n} from "next/headers";',
  ])("a foreign import: %s", (code) => {
    expect(foreignImports(code)).toHaveLength(1);
  });

  it.each([
    'import "server-only";',
    'import { a } from "node:crypto";',
    'import { a } from "drizzle-orm/pg-core";',
    'import { z } from "zod";',
    'import { a } from "@/db/schema/email-outbox";',
    'export type { A } from "./message";',
  ])("an allowed import: %s", (code) => {
    expect(foreignImports(code)).toEqual([]);
  });

  it.each(["// Hourglass", "const workspaceId = 1;", "startTimer()", "a password", "invites"])("a product word: %s", (code) => {
    expect(code).toMatch(PRODUCT_WORD);
  });

  it.each(["process.env.A", "process?.env", 'process["env"]', "const { env } = process;", "globalThis.process.env"])("a read of the environment: %s", (code) => {
    expect(code).toMatch(READS_ENV);
  });

  it.each([
    'import { a } from "@/server/email/seal";',
    'import { a } from "./email/seal";',
    'import { a } from "../../src/server/email/seal";',
    'export * from "@/server/email/outbox";',
    'const a = await import("../server/email/outbox");',
  ])("an import past the index: %s", (code) => {
    expect(deepImports(code)).toHaveLength(1);
  });

  it.each(['import { a } from "@/server/email";', 'import { a } from "./email";', 'import { a } from "@/db/schema/email-outbox";'])("an import of the index: %s", (code) => {
    expect(deepImports(code)).toEqual([]);
  });

  it.each(["db.select().from(emailOutbox)", "sql`delete from email_outbox`"])("the table: %s", (code) => {
    expect(code).toMatch(TABLE);
  });
});
