import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";
import { DB_BOUNDARY_MESSAGE } from "../../eslint.config.mjs";

const root = join(import.meta.dirname, "../..");
const eslint = new ESLint({ cwd: root });

const dbImports = {
  "static @/db": 'import { db } from "@/db";',
  "static @/db/client": 'import { getDb } from "@/db/client";',
  "static relative ../../db": 'import { getDb } from "../../db";',
  "dynamic @/db/client": 'export const load = () => import("@/db/client");',
  "dynamic relative ../../db": 'export const load = () => import("../../db");',
  'export * from "@/db"': 'export * from "@/db";',
  'export { x } from "../db"': 'export { x } from "../db";',
};

async function boundaryErrors(code: string, filePath: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: join(root, filePath) });
  return (result?.messages ?? []).filter((m) => m.message.includes(DB_BOUNDARY_MESSAGE)).map((m) => m.message);
}

describe("data-access boundary lint", { timeout: 30_000 }, () => {
  it.each(Object.entries(dbImports))("rejects %s from src/app with the fix message", async (_, code) => {
    expect(await boundaryErrors(code, "src/app/(app)/fixture/page.tsx")).toHaveLength(1);
  });

  it.each(Object.entries(dbImports))("allows %s from src/server", async (_, code) => {
    expect(await boundaryErrors(code, "src/server/fixture.ts")).toEqual([]);
  });
});

it('every module under src/server starts with import "server-only"', () => {
  const dir = join(root, "src/server");
  const missing = readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
    .filter((f) => !readFileSync(join(dir, f), "utf8").startsWith('import "server-only";'));
  expect(missing, 'add import "server-only"; as the first line').toEqual([]);
});

const src = join(root, "src");
const sourceFiles = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f));
const sourcesMatching = (pattern: RegExp) => sourceFiles.filter((f) => pattern.test(readFileSync(join(src, f), "utf8"))).sort();

it("only the rate modules, the seed writer and the workspace purge touch billable_rates, so no other query can hand a member a rate", () => {
  expect(sourcesMatching(/\bbillableRates\b|\bbillable_rates\b/)).toEqual(["db/schema/billable-rates.ts", "db/seed/write.ts", "server/entry-amounts.ts", "server/rates.ts", "server/workspace-purge.ts"]);
});

it("only rates.ts touches workspace_currency_changes, and the workspace purge names it", () => {
  expect(sourcesMatching(/\bworkspaceCurrencyChanges\b|\bworkspace_currency_changes\b/)).toEqual(["db/schema/currency-changes.ts", "server/rates.ts", "server/workspace-purge.ts"]);
});

/** Any import of the module, however it is written: static, re-export, side effect, dynamic, alias or relative. */
const IMPORTS_ENTRY_AMOUNTS = /(?:\bfrom|\bimport|\brequire)\s*\(?\s*["'`][^"'`\n]*\bentry-amounts(?:\.[jt]s)?["'`]/;

// Its expressions check no role. A module that imports it takes the currency from readCurrency and is listed here.
it("only the reports import entry-amounts.ts, so no other query can hand a member an amount", () => {
  expect(sourcesMatching(IMPORTS_ENTRY_AMOUNTS)).toEqual(["server/reports.ts"]);
});

it.each([
  'import { entryRateMinor } from "@/server/entry-amounts";',
  'import { entryRateMinor } from "./entry-amounts";',
  'import * as amounts from "../server/entry-amounts.ts";',
  'export * from "./entry-amounts";',
  'import "./entry-amounts";',
  'const amounts = await import("@/server/entry-amounts");',
  "const amounts = require('../entry-amounts');",
])("the import scan sees %s", (code) => {
  expect(code).toMatch(IMPORTS_ENTRY_AMOUNTS);
});
