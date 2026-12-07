import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Direction §7 and §8: a control never loses its outline without a replacement ring, and a menu item that shows
// keyboard focus with a fill alone (accent on popover is about 1.2:1) fails WCAG 2.2 focus contrast (3:1).
const root = process.cwd();
const dirs = ["ui", "shell", "layout", "tracker"].map((d) => join(root, "src/components", d));
const files = dirs.flatMap((dir) => readdirSync(dir).filter((f) => /\.tsx?$/.test(f) && !f.includes(".test.")).map((f) => join(dir, f)));

const FOCUS_VARIANT = /(?:^|\s)(?:focus|focus-visible|data-highlighted):/;
const DROPS_OUTLINE_OR_FILLS = /outline-(?:none|hidden)|(?:focus|focus-visible|data-highlighted):bg-/;
const FOCUS_RING = /(?:focus|focus-visible|data-highlighted):ring-2/;

function classStrings(source: string): string[] {
  return [...source.matchAll(/"([^"\n]+)"|`([^`]+)`/g)].map((m) => m[1] ?? m[2] ?? "");
}

export function focusProblems(source: string): string[] {
  return classStrings(source).filter((c) => FOCUS_VARIANT.test(c) && DROPS_OUTLINE_OR_FILLS.test(c) && !FOCUS_RING.test(c));
}

describe("keyboard focus is always drawn", () => {
  it("finds the files it guards", () => {
    expect(files.length).toBeGreaterThan(20);
  });

  it.each(files.map((f) => [f.slice(root.length + 1), f]))("%s has a ring wherever it removes the outline or fills on focus", (_name, file) => {
    expect(focusProblems(readFileSync(file as string, "utf8"))).toEqual([]);
  });

  it("flags a menu item that shows focus with a fill alone", () => {
    expect(focusProblems('const item = "flex outline-hidden data-highlighted:bg-accent";')).toHaveLength(1);
    expect(focusProblems('const item = "flex outline-none focus:bg-accent";')).toHaveLength(1);
  });

  it("accepts an item that adds the ring", () => {
    expect(focusProblems('const item = "flex outline-hidden data-highlighted:bg-accent data-highlighted:ring-2";')).toEqual([]);
  });
});
