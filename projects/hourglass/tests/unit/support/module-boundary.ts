// The scan behind the boundary tests of folders that another product can take as they are. Each test says what its
// folder may import and which words it may not know.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";

const root = process.cwd();
const isCode = (file: string) => /\.[mc]?[jt]sx?$/.test(file);

export const isTest = (file: string) => /\.(test|spec)\.[jt]sx?$/.test(file);
export const read = (file: string) => readFileSync(join(root, file), "utf8");
export const under = (dir: string): string[] =>
  existsSync(join(root, dir)) ? readdirSync(join(root, dir), { recursive: true, encoding: "utf8" }).filter(isCode).map((f) => posix.join(dir, f)) : [];

/** The code of the folders themselves, and of everything around them, tests included there. */
export function splitCode(folders: readonly string[]): { own: string[]; outside: string[] } {
  const inside = (file: string) => folders.some((folder) => file.startsWith(folder));
  return { own: folders.flatMap(under).filter((f) => !isTest(f)), outside: ["src", "scripts", "tests"].flatMap(under).filter((f) => !inside(f)) };
}

/** What may stand before a path: space and comments. A block comment ends at its first closing mark. */
const GAP = String.raw`(?:\s|\/\*(?:[^*]|\*(?!\/))*\*\/|\/\/[^\n]*\n)*`;
const NAMED = new RegExp(String.raw`\b(?:from|import|require)${GAP}\(?${GAP}(["'\x60])([^"'\x60\n]*)\1`, "g");
const COMPUTED = new RegExp(String.raw`\b(?:import|require)${GAP}\(${GAP}(?!["'\x60\s]|/[*/])`, "g");
const CLAUSE = new RegExp(String.raw`\b(import|export)\s+([^"'\x60;]*?)\s*\bfrom${GAP}["']([^"'\n]+)["']`, "g");

/** What follows `from`, `import`, `import(`, `require(`. A call whose argument is not a plain string gives `<computed>`. */
export function importsOf(code: string): string[] {
  const named = [...code.matchAll(NAMED)].map((m) => m[2] ?? "");
  const computed = [...code.matchAll(COMPUTED)].map(() => "<computed>");
  return [...named, ...computed];
}

/** The path that an import in `file` leads to, from the project's root. A package stays as it is. */
export function importTarget(spec: string, file: string): string {
  if (spec.startsWith("@/")) return posix.join("src", spec.slice(2));
  return spec.startsWith(".") ? posix.join(posix.dirname(file), spec) : spec;
}

/** The imports of `file` that reach past the index of `folder` ("src/server/x/"). */
export const deepImports = (code: string, file: string, folder: string): string[] => importsOf(code).filter((spec) => importTarget(spec, file).startsWith(folder));

export const READS_ENV = /\bprocess\s*[!?]?\s*\.\s*env\b|\bprocess\s*!?\s*(\?\.)?\s*\[|=\s*(globalThis\s*[!?]?\s*\.\s*)?process\b/;

/** The clause of every `import … from` and `export … from`, with the path it names. */
export const clausesFrom = (code: string): { keyword: string; clause: string; spec: string }[] =>
  [...code.matchAll(CLAUSE)].map((m) => ({ keyword: m[1] ?? "", clause: m[2] ?? "", spec: m[3] ?? "" }));

/** The file of `files` that an import in `file` leads to; null for a package or an asset. An unknown path stays as it is. */
export function resolveImport(spec: string, file: string, files: ReadonlySet<string>): string | null {
  if (spec !== "<computed>" && !spec.startsWith(".") && !spec.startsWith("@/")) return null;
  const target = importTarget(spec, file);
  const found = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"].map((end) => target + end).find((path) => files.has(path));
  return found ?? (/\.(css|webp|png|jpg|svg)$/.test(target) ? null : target);
}
