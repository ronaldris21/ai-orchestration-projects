import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ENTRIES = ["fixtures/docker-stub-cli.ts", "helpers/docker-policy.ts"].map((f) => fileURLToPath(new URL(f, import.meta.url)));
const ALLOWED_MODULES = new Set(["node:fs", "node:path", "yaml"]);
const EXEC_API = /child_process|worker_threads|node:cluster|node:vm|\bexecFile|\bexecSync|\bspawn|\bfork\b|\beval\s*\(|\bFunction\s*\(|process\.binding|\bimport\s*\(/;
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*|\brequire\s*\(\s*)["']([^"']+)["']/g;

function resolveRelative(from: string, spec: string): string {
  const base = resolve(dirname(from), spec);
  return [base, `${base}.ts`].find((c) => c.endsWith(".ts") && existsSync(c)) ?? base;
}

/** Every file the entries import, following relative imports; `modules` holds every bare or node: specifier met on the way. */
function importGraph(entries: string[]): { files: string[]; modules: Set<string> } {
  const files: string[] = [];
  const modules = new Set<string>();
  const queue = [...entries];
  while (queue.length) {
    const file = queue.pop()!;
    if (files.includes(file)) continue;
    files.push(file);
    for (const m of readFileSync(file, "utf8").matchAll(SPECIFIER)) {
      const spec = m[1]!;
      if (spec.startsWith(".")) queue.push(resolveRelative(file, spec));
      else modules.add(spec);
    }
  }
  return { files, modules };
}

describe("the docker stub never runs a program", () => {
  const graph = importGraph(ENTRIES);

  it("reaches the stub and the policy, and nothing outside tests/unit", () => {
    expect(graph.files.length).toBeGreaterThanOrEqual(2);
    for (const f of graph.files) expect(f).toContain("/tests/unit/");
  });

  it("imports only node:fs, node:path and yaml besides each other", () => {
    expect([...graph.modules].filter((m) => !ALLOWED_MODULES.has(m))).toEqual([]);
  });

  it("uses no process or code-evaluation API in any file it reaches", () => {
    for (const f of graph.files) expect(readFileSync(f, "utf8"), f).not.toMatch(EXEC_API);
  });

  it("its import scan sees a planted import (self-test)", () => {
    const planted = importGraph([fileURLToPath(import.meta.url)]);
    expect(planted.modules.has("node:fs")).toBe(true);
    expect(planted.modules.has("vitest")).toBe(true);
  });
});
