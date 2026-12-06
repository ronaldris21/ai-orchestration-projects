// Enforces class `guessed-port`: nothing picks a 3300–3399 port with Math.random() or a listen-then-close check. Ports in
// that range are claimed through scripts/lib/ports.ts (a per-port lock held from choosing to release), because the gap
// between "picked" and "bound by docker or Next" is where two parallel runs meet (CLK-90).
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "../..");
const SELF = "tests/unit/no-guessed-ports.test.ts";
const OWNER = "scripts/lib/ports.ts";

const GUESS = /\b3[0-9]{3}\s*\+\s*(?:Math\.floor\(\s*)?Math\.random|\b3[0-9]{3}\s*\+\s*\(\s*\w+\s*\+\s*\w+\s*\)\s*%|\bfreePort\b|\bREHEARSAL_PORTS\b/;

function tsFiles(dir: string): string[] {
  return readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
    .map((f) => join(dir, f))
    .filter((rel) => /\.ts$/.test(rel) && !rel.includes("node_modules"));
}

const files = [...tsFiles("scripts"), ...tsFiles("tests"), ...tsFiles("src")].filter((f) => f !== SELF && f !== OWNER);

describe("33xx ports are claimed, never guessed", () => {
  it("no file picks a port with Math.random() or a free-port probe", () => {
    const found = files.flatMap((f) =>
      readFileSync(join(root, f), "utf8")
        .split("\n")
        .flatMap((line, i) => (GUESS.test(line) ? [`${f}:${i + 1}  ${line.trim()}`] : [])),
    );
    expect(files.length).toBeGreaterThan(0);
    expect(found, "claim the port with claimPort() from scripts/lib/ports.ts").toEqual([]);
  });

  it("the scan catches the shapes that caused CLK-90", () => {
    for (const bad of [
      "const port = 3300 + Math.floor(Math.random() * 100);",
      "const port = REHEARSAL_PORTS.min + Math.floor(Math.random() * (REHEARSAL_PORTS.max - REHEARSAL_PORTS.min + 1));",
      "const port = await freePort();",
    ]) {
      expect(GUESS.test(bad), bad).toBe(true);
    }
  });
});
