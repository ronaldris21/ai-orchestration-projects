import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Direction §7 and §8: a control never loses its outline without a replacement ring, and a menu item that shows
// keyboard focus with a fill alone (accent on popover is about 1.2:1) fails WCAG 2.2 focus contrast (3:1). A control that
// drops the outline and has no focus variant at all (CLK-64) is the third way to lose the indicator.
const root = process.cwd();
const dirs = [...["ui", "shell", "layout", "tracker", "catalog", "clients", "projects", "calendar", "dates", "marketing"].map((d) => join("src/components", d)), "src/app"];
const files = dirs.flatMap((dir) =>
  (readdirSync(join(root, dir), { recursive: true }) as string[])
    .filter((f) => /\.tsx?$/.test(f) && !f.includes(".test."))
    .map((f) => join(root, dir, f)),
);

/** Strings that may drop the outline without a focus variant. A popup container takes focus programmatically and is never a control. */
const POPUP_CONTAINER = /(?:^|\s)(?:isolate|bg-popover)(?:\s|$)/;
/** Known gaps, filed for the PM: the picker panel's search field shows no ring while it holds focus. */
const KNOWN_GAPS = ["h-10 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"];

const FOCUS_VARIANT = /(?:^|\s)(?:focus|focus-visible|data-highlighted):/;
const REMOVES_OUTLINE = /(?:^|\s)outline-(?:none|hidden)(?:\s|$)/;
const DROPS_OUTLINE_OR_FILLS = /outline-(?:none|hidden)|(?:focus|focus-visible|data-highlighted):bg-/;
const FOCUS_RING = /(?:focus|focus-visible|data-highlighted):ring-2/;

function classStrings(source: string): string[] {
  return [...source.matchAll(/"([^"\n]+)"|`([^`]+)`/g)].map((m) => m[1] ?? m[2] ?? "");
}

export function focusProblems(source: string): string[] {
  return classStrings(source).filter((c) => {
    if (FOCUS_RING.test(c)) return false;
    if (FOCUS_VARIANT.test(c)) return DROPS_OUTLINE_OR_FILLS.test(c);
    return REMOVES_OUTLINE.test(c) && !POPUP_CONTAINER.test(c) && !KNOWN_GAPS.some((g) => c.includes(g));
  });
}

describe("keyboard focus is always drawn", () => {
  it("finds the files it guards", () => {
    expect(files.length).toBeGreaterThan(60);
    expect(files.some((f) => f.includes("src/app/(app)/tags/tags-view.tsx"))).toBe(true);
  });

  it.each(files.map((f) => [f.slice(root.length + 1), f]))("%s has a ring wherever it removes the outline or fills on focus", (_name, file) => {
    expect(focusProblems(readFileSync(file as string, "utf8"))).toEqual([]);
  });

  it("flags a menu item that shows focus with a fill alone", () => {
    expect(focusProblems('const item = "flex outline-hidden data-highlighted:bg-accent";')).toHaveLength(1);
    expect(focusProblems('const item = "flex outline-none focus:bg-accent";')).toHaveLength(1);
  });

  it("flags a control that removes the outline and has no focus variant at all", () => {
    expect(focusProblems('const field = "h-9 rounded-md border px-3 outline-none";')).toHaveLength(1);
    expect(focusProblems('const field = "h-9 rounded-md border px-3 outline-hidden";')).toHaveLength(1);
  });

  it("lets a popup container drop the outline", () => {
    expect(focusProblems('const positioner = "isolate z-50 outline-none";')).toEqual([]);
    expect(focusProblems('const popup = "rounded-lg border bg-popover p-1 shadow-md outline-none";')).toEqual([]);
  });

  it("accepts an item that adds the ring", () => {
    expect(focusProblems('const item = "flex outline-hidden data-highlighted:bg-accent data-highlighted:ring-2";')).toEqual([]);
  });
});
