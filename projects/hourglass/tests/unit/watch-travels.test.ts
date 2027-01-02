// CLK-56: the watch core is meant to move to another product as it is. It may import node: modules and its own files,
// and it names no port and no product.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const CORE = join(import.meta.dirname, "../../scripts/lib/watch");
const IMPORT = /(?:\bfrom|\bimport|\brequire)\s*\(?\s*["']([^"']+)["']/g;

/** What ties a file of the core to something outside it. Its tests may also import the test runner. */
function ties(file: string, text: string): string[] {
  const allowed = (from: string) => from.startsWith("node:") || /^\.\/[^/]+$/.test(from) || (file.endsWith(".test.ts") && from === "vitest");
  return [
    ...[...text.matchAll(IMPORT)].filter(([, from]) => !allowed(from!)).map(([, from]) => `${file} imports ${from}`),
    ...(text.match(/hourglass|clockify/gi) ?? []).map((word) => `${file} names ${word}`),
    ...(text.match(/localhost:\d+|127\.0\.0\.1:\d+|\b(?:3000|3001|3100|3200|3300|5432[123])\b/g) ?? []).map((port) => `${file} names ${port}`),
  ];
}

describe("the watch core travels", () => {
  it("is tied to nothing outside its folder", () => {
    const files = readdirSync(CORE, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts"));
    expect(files).toEqual(expect.arrayContaining(["types.ts", "judge.ts", "message.ts", "store.ts", "pass.ts"]));
    expect(files.flatMap((file) => ties(file, readFileSync(join(CORE, file), "utf8")))).toEqual([]);
  });

  it("would see a tie", () => {
    const planted = ['import { x } from "../env";', 'const a = await import("zod");', "// hourglass at localhost:3200"].join("\n");
    expect(ties("a.ts", planted)).toEqual(["a.ts imports ../env", "a.ts imports zod", "a.ts names hourglass", "a.ts names localhost:3200"]);
  });
});
