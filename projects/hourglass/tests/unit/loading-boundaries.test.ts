import { existsSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const APP = join(import.meta.dirname, "../../src/app/(app)");

function pageDirs(dir: string): string[] {
  const found = existsSync(join(dir, "page.tsx")) ? [dir] : [];
  const children = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory());
  return [...found, ...children.flatMap((e) => pageDirs(join(dir, e.name)))];
}

function nearestLoading(dir: string): string | null {
  for (let d = dir; d.startsWith(APP); d = join(d, "..")) {
    if (existsSync(join(d, "loading.tsx"))) return d;
  }
  return null;
}

describe("route-level loading boundaries", () => {
  const screens = pageDirs(APP).filter((d) => d !== APP);

  it("finds the app screens", () => {
    expect(screens.length).toBeGreaterThanOrEqual(8);
  });

  it.each(screens.map((d) => [relative(APP, d), d]))("%s has a loading.tsx at or above it", (_name, dir) => {
    expect(nearestLoading(dir!)).not.toBeNull();
  });

  it("each data screen has its own skeleton rather than the generic one", () => {
    for (const name of ["tracker", "clients", "projects", "tags", "team", "settings", "profile"]) {
      expect(existsSync(join(APP, name, "loading.tsx")), name).toBe(true);
    }
  });
});
