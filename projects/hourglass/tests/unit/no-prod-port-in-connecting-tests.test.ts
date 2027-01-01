// A test that can really connect (integration, e2e, smoke) never names the production database port: it redirects with
// `?port=1` (refused at once) or a nonexistent database name instead. The 54323 literal stays in non-connecting unit
// tables (target-guard, db-targets, policy). The allow-list is empty on purpose (CLK-102 rev 4, F3).
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** The number, its name in db-targets.ts, and `PORTS.db` (src/config/ports.ts), also as a `db` taken out of `PORTS`. */
const TOKEN = /54323|PROD_DB_PORT|\bPORTS\s*\??\.\s*db\b|\bPORTS\s*(?:\?\.)?\[\s*["'`]db\b|\bdb\b[^;=]*\}\s*=\s*PORTS\b/g;
const SOURCE = /\.(ts|mts|tsx)$/;

function* files(dir: string): Generator<string> {
  for (const rel of readdirSync(dir, { recursive: true, encoding: "utf8" })) {
    if (SOURCE.test(rel) && !/(^|\/)(node_modules|__screenshots__)\//.test(rel)) yield join(dir, rel);
  }
}

/** Every `file:line` under `root` that names the production port. */
export function prodPortHits(root: string): string[] {
  const hits = new Set<string>();
  for (const f of files(root)) {
    const text = readFileSync(f, "utf8");
    for (const m of text.matchAll(TOKEN)) hits.add(`${f}:${text.slice(0, m.index).split("\n").length}`);
  }
  return [...hits];
}

describe("no connecting test names the production database port", () => {
  const tests = join(import.meta.dirname, "..");
  it.each(["integration", "e2e", "smoke"])("tests/%s has no 54323, PROD_DB_PORT or PORTS.db", (dir) => {
    expect(prodPortHits(join(tests, dir))).toEqual([]);
  });

  it("sees a planted URL on the production port (self-test)", () => {
    const tmp = mkdtempSync(join(tmpdir(), "prodport-"));
    try {
      mkdirSync(join(tmp, "deep"));
      writeFileSync(join(tmp, "deep", "x.test.ts"), 'const url = "postgres://u:p@localhost:54323/ci_1";\n');
      writeFileSync(join(tmp, "ok.ts"), 'const url = "postgres://u:p@localhost:1/ci_1";\n');
      expect(prodPortHits(tmp)).toEqual([join(tmp, "deep", "x.test.ts") + ":1"]);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it.each([
    ["PORTS.db", "const url = `postgres://u:p@localhost:${PORTS.db.production}/ci_1`;", 2],
    ["PORTS.db over two lines", "const port = PORTS\n  .db.production;", 2],
    ['PORTS["db"]', 'const port = PORTS["db"].production;', 2],
    ["db taken out of PORTS", "const { app, db } = PORTS;", 2],
    ["db taken out under another name", "const { db: servers } = PORTS;", 2],
    ["the port taken out at once, over several lines", "const {\n  db: { production },\n} = PORTS;", 3],
  ])("sees a planted %s (self-test)", (_label, code, line) => {
    const tmp = mkdtempSync(join(tmpdir(), "prodport-"));
    try {
      writeFileSync(join(tmp, "x.test.ts"), `import { PORTS } from "../../src/config/ports";\n${code}\n`);
      writeFileSync(join(tmp, "ok.ts"), "const db = connect();\nconst { app, previews } = PORTS;\nconst port = PORTS.app.testing;\n");
      expect(prodPortHits(tmp)).toEqual([`${join(tmp, "x.test.ts")}:${line}`]);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
