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

it("only the rates module touches billable_rates, so no other query can hand a member a rate", () => {
  const src = join(root, "src");
  const users = readdirSync(src, { recursive: true, encoding: "utf8" })
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
    .filter((f) => /\bbillableRates\b|\bbillable_rates\b/.test(readFileSync(join(src, f), "utf8")));
  expect(users.sort()).toEqual(["db/schema/billable-rates.ts", "server/rates.ts"]);
});
