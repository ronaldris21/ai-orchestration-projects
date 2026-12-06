import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";
import { DB_BOUNDARY_MESSAGE } from "../../eslint.config.mjs";

const root = join(import.meta.dirname, "../..");
const fixture = readFileSync(join(root, "tests/fixtures/page-imports-db.tsx"), "utf8");

async function boundaryErrors(filePath: string): Promise<string[]> {
  const [result] = await new ESLint({ cwd: root }).lintText(fixture, { filePath });
  return (result?.messages ?? []).filter((m) => m.ruleId === "no-restricted-imports").map((m) => m.message);
}

describe("data-access boundary", () => {
  it("lint rejects @/db imports from src/app and names the fix", { timeout: 30_000 }, async () => {
    const errors = await boundaryErrors(join(root, "src/app/(app)/fixture/page.tsx"));
    expect(errors).toHaveLength(2);
    for (const e of errors) expect(e).toContain(DB_BOUNDARY_MESSAGE);
  });

  it("lint allows @/db imports from src/server", { timeout: 30_000 }, async () => {
    expect(await boundaryErrors(join(root, "src/server/fixture.tsx"))).toEqual([]);
  });

  it('every src/server module starts with import "server-only"', () => {
    const dir = join(root, "src/server");
    const missing = readdirSync(dir)
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
      .filter((f) => !readFileSync(join(dir, f), "utf8").startsWith('import "server-only";'));
    expect(missing, 'add import "server-only"; as the first line').toEqual([]);
  });
});
