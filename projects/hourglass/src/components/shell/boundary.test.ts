import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The shell (and the shared primitives in ui/ and layout/) can become a reusable module (Sprint 8) only while they know nothing
// about the product. Brand, navigation and page content come in from src/config/ and src/app/.
const dirs = ["src/components/shell", "src/components/ui", "src/components/layout"].map((d) => join(process.cwd(), d));
const files = dirs.flatMap((dir) => readdirSync(dir).filter((f) => /\.tsx?$/.test(f) && !f.includes(".test.")).map((f) => join(dir, f)));

const PRODUCT_IMPORT = /from\s+["']@\/(components\/(tracker|clients|projects|brand)|config|server|db|lib\/time)/;
const PRODUCT_WORD = /\b(tracker|timer|billable|hourglass|clockify|time entr(y|ies))\b/i;

describe("the app shell and ui primitives stay product-agnostic", () => {
  it("finds the files it guards", () => {
    expect(files.length).toBeGreaterThan(10);
  });

  it.each(files.map((f) => [f.slice(process.cwd().length + 1), f]))("%s imports nothing product-specific", (_name, file) => {
    expect(readFileSync(file as string, "utf8")).not.toMatch(PRODUCT_IMPORT);
  });

  it.each(files.map((f) => [f.slice(process.cwd().length + 1), f]))("%s never names a time-tracking concept", (_name, file) => {
    expect(readFileSync(file as string, "utf8")).not.toMatch(PRODUCT_WORD);
  });
});
