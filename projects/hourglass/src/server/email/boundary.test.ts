import { describe, expect, it } from "vitest";
import { deepImports, importsOf, isTest, read, READS_ENV, splitCode } from "../../../tests/unit/support/module-boundary";

// The next product takes this folder as it is (README.md), so it may know nothing about this one, and the rest of the
// app may reach it only through its index.
const FOLDER = "src/server/email/";
const { own, outside } = splitCode([FOLDER]);

const ALLOWED = /^(server-only|node:(?!(process|module)$)[\w/]+|drizzle-orm(\/[\w-]+)*|zod|@\/db\/schema\/email-outbox|\.\/[\w-]+)$/;
const foreignImports = (code: string) => importsOf(code).filter((i) => !ALLOWED.test(i));
const PRODUCT_WORD = /hourglass|clockify|timer|tracker|billable|workspace|invite|password/i;
const TABLE = /\bemailOutbox\b|\bemail_outbox\b/;

describe("the email folder knows nothing about the product", () => {
  it("finds the files it guards", () => {
    expect(own).toEqual(expect.arrayContaining(["message", "settings", "seal", "sender", "outbox", "worker", "mailbox", "http-sender", "index"].map((f) => `${FOLDER}${f}.ts`)));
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
    expect(outside.filter((f) => deepImports(read(f), f, FOLDER).length > 0)).toEqual([]);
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
    'import { createRequire } from "node:module";',
    'import { a } from /* why */ "@/server/auth";',
    'import { a } from // why\n  "@/server/auth";',
    'const a = await import(/* why */ "@/server/auth");',
    "const a = await import(/* why */ name);",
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

  it.each(["process.env.A", "process?.env", 'process["env"]', "const { env } = process;", "globalThis.process.env", "process!.env", "const { env } = globalThis.process;", 'process!["env"]'])("a read of the environment: %s", (code) => {
    expect(code).toMatch(READS_ENV);
  });

  it.each([
    ["src/app/page.tsx", 'import { a } from "@/server/email/seal";'],
    ["src/app/page.tsx", 'import { a } from "@/server//email/seal";'],
    ["src/server/mailer.ts", 'import { a } from "./email/seal";'],
    ["tests/unit/a.test.ts", 'import { a } from "../../src/server/email/seal";'],
    ["src/app/page.tsx", 'export * from "@/server/email/outbox";'],
    ["src/lib/a.ts", 'const a = await import("../server/email/outbox");'],
  ])("an import past the index, in %s: %s", (file, code) => {
    expect(deepImports(code, file, FOLDER)).toHaveLength(1);
  });

  it.each([
    ["src/app/page.tsx", 'import { a } from "@/server/email";'],
    ["src/server/mailer.ts", 'import { a } from "./email";'],
    ["src/db/schema/index.ts", 'export * from "@/db/schema/email-outbox";'],
  ])("no import past the index, in %s: %s", (file, code) => {
    expect(deepImports(code, file, FOLDER)).toEqual([]);
  });

  it.each(["db.select().from(emailOutbox)", "sql`delete from email_outbox`"])("the table: %s", (code) => {
    expect(code).toMatch(TABLE);
  });
});
