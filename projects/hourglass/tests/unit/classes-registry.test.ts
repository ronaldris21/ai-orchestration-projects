// CLK-274: classes.tsv keeps one row per class in LC_ALL=C order, so two PRs that each add a row rarely add in the
// same place. ai-classes judges the same shape, but CI does not run it: this test keeps the order in every PR.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const registry = ".ai-setup/classes.tsv";
const sortIt = `LC_ALL=C sort -o projects/hourglass/${registry} projects/hourglass/${registry}`;

/** The first thing wrong with a class registry's text, naming the row, or null. */
function problem(text: string): string | null {
  const keys = text
    .split("\n")
    .filter((line) => line !== "" && !line.startsWith("#"))
    .map((line) => line.split("\t")[0]!);
  if (keys.length === 0) return "no class row: the file is empty or only comments";
  const seen = new Set<string>();
  let last = "";
  for (const key of keys) {
    // Conflict markers left at the top of the file are in order, so the shape of a key is checked too.
    if (!/^[a-z0-9][a-z0-9-]*$/.test(key)) return `not a class row: ${key}`;
    if (seen.has(key)) return `two rows for one class: ${key} (make them one row)`;
    // The names are ASCII, where this comparison and LC_ALL=C agree.
    if (key < last) return `row out of order: ${key} (run: ${sortIt})`;
    seen.add(key);
    last = key;
  }
  return null;
}

const rows = (...keys: string[]) => keys.map((key) => `${key}\t-\tnone\n`).join("");

describe("class registry", () => {
  it("has one row per class, in LC_ALL=C order", () => {
    expect(problem(readFileSync(join(import.meta.dirname, "../..", registry), "utf8"))).toBeNull();
  });

  it.each([
    ["an empty file", "", "no class row"],
    ["a header only", "# class\taliases\tenforcer\n# one row per class\n", "no class row"],
    ["a row appended at the end", rows("b", "c", "a"), "row out of order: a "],
    ["two rows for one class", rows("a", "b", "a"), "two rows for one class: a "],
    ["a conflict marker left at the top", `<<<<<<< HEAD\n${rows("a")}`, "not a class row: <<<<<<< HEAD"],
  ])("is rejected, with the row named: %s", (_label, text, message) => {
    expect(problem(text)).toContain(message);
  });

  it("accepts comments and rows in order", () => {
    expect(problem(`# class\taliases\tenforcer\n${rows("10", "9", "a", "a-b", "ab")}`)).toBeNull();
  });
});
