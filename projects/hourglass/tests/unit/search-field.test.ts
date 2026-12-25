// One search box (CLK-409): a page that builds its own misses the icon, the clear button and the phone size.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(__dirname, "../../src");
const THE_FIELD = "components/ui/search-field.tsx";
/** A search input written by hand: `type="search"`, `type={"search"}` or `{ type: "search" }`. */
const SEARCH_INPUT = /\btype\s*[=:]\s*\{?\s*["'`]search["'`]/;

const searchInputs = (files: Record<string, string>) => Object.keys(files).filter((file) => file !== THE_FIELD && SEARCH_INPUT.test(files[file]!));

function sources(): Record<string, string> {
  const names = (readdirSync(SRC, { recursive: true }) as string[]).filter((f) => f.endsWith(".tsx"));
  return Object.fromEntries(names.map((f) => [f.split(path.sep).join("/"), readFileSync(path.join(SRC, f), "utf8")]));
}

describe("one search field", () => {
  it("is the only place a search input is written", () => {
    const files = sources();
    expect(files[THE_FIELD]).toMatch(SEARCH_INPUT);
    expect(searchInputs(files)).toEqual([]);
  });

  it("reports a second one", () => {
    const planted = { "app/(app)/tags/own-search.tsx": `<Input aria-label="Search" type="search" />`, "components/x.tsx": `const props = { type: 'search' };`, [THE_FIELD]: `type="search"` };
    expect(searchInputs(planted)).toEqual(["app/(app)/tags/own-search.tsx", "components/x.tsx"]);
  });
});
