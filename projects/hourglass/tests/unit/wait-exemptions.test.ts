// CLK-91: `pnpm lint` refuses waitForTimeout under tests/, and an eslint-disable gets past it. This lints tests/ with every
// comment ignored, so each remaining sleep is counted however it is excused, and only the agreed ones may be there.
import { join, relative } from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "../..");

/** Sleeps a reviewer agreed to, by file. The reason is on each one's eslint-disable comment. */
const AGREED: Record<string, number> = {
  "tests/e2e/calendar-running.spec.ts": 1,
  "tests/e2e/clients.spec.ts": 1,
  "tests/e2e/hg.spec.ts": 1,
  "tests/e2e/reports-states.spec.ts": 1,
  "tests/e2e/timer.spec.ts": 1,
  "tests/e2e/tracker-list.spec.ts": 1,
};

describe("sleeps in tests", { timeout: 120_000 }, () => {
  it("are only the agreed ones: none added, none left over", async () => {
    const results = await new ESLint({ cwd: root, allowInlineConfig: false }).lintFiles(["tests"]);
    const found: Record<string, number> = {};
    for (const { filePath, messages } of results) {
      const sleeps = messages.filter((m) => m.ruleId === "no-restricted-properties").length;
      if (sleeps) found[relative(root, filePath)] = sleeps;
    }
    expect(found, "wait for state instead; if time really has to pass, a reviewer agrees and AGREED changes").toEqual(AGREED);
  });

  const sleep = "await page.waitForTimeout(1);";
  const rulesFor = async (code: string) => {
    const [result] = await new ESLint({ cwd: root }).lintText(code, { filePath: join(root, "tests/e2e/planted.spec.ts") });
    return result!.messages.map((m) => m.ruleId);
  };

  it.each([
    ["no reason", `// eslint-disable-next-line no-restricted-properties\n${sleep}`],
    ["an empty reason", `// eslint-disable-next-line no-restricted-properties -- \n${sleep}`],
    ["only dashes", `// eslint-disable-next-line no-restricted-properties --- \n${sleep}`],
    ["a whole file", `/* eslint-disable no-restricted-properties */\n${sleep}`],
    ["the same line", `${sleep} // eslint-disable-line no-restricted-properties`],
    ["no rule named", `// eslint-disable-next-line\n${sleep}`],
  ])("an eslint-disable without a reason fails lint: %s", async (_name, code) => {
    expect(await rulesFor(`declare const page: { waitForTimeout(ms: number): Promise<void> };\n${code}\n`)).toContain("hourglass-tests/exemption-needs-reason");
  });

  it("an eslint-disable with a reason passes lint (the count above still sees its sleep)", async () => {
    const code = `declare const page: { waitForTimeout(ms: number): Promise<void> };\n// eslint-disable-next-line no-restricted-properties -- why\n${sleep}\n`;
    expect(await rulesFor(code)).toEqual([]);
  });
});
