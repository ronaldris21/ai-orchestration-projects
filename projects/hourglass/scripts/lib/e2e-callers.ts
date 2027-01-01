// Finds the code that starts the standalone server and checks that every e2e one goes through ./e2e-server (CLK-217).
// The callers are read from the code, so adding one needs no edit to the test that runs this (it conflicted four times
// on 2026-12-10 as a hard-coded list). Used by e2e-server.test.ts.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CI_E2E_SERVER } from "./e2e-server";

export interface SourceFile {
  file: string;
  text: string;
}

const SERVER_MODULE = "scripts/lib/server.ts";
const IMPORTS_E2E_SERVER = /\bfrom\s+["'][^"']*\/e2e-server["']/;
const START_CALL = /(?<!function )\bstartStandalone\(/g;
const INLINE_START_CALL = /(?<!function )\bstartStandalone\(\{([^}]*)\}\)/g;
const PREVIEW_OPTIONS = /appEnv:\s*"preview"/;
const OWNER_URL = /\bdatabaseUrl:\s*(?:\w+\.url\b|process\.env\.E2E_DATABASE_URL\b)/;
const SUITE_DATABASE = /\bprocess\.env\.E2E_APP_DATABASE_URL\b/;
const CI_E2E_OPTION_NAMES = Object.keys(CI_E2E_SERVER);
const SPAWNS_STANDALONE = /\bSTANDALONE_SERVER\b|["']standalone["']\s*,\s*["']server\.js["']|\b(?:spawn|exec|fork)\w*\([^)]*standalone\/server\.js/;

export function readSources(root: string, dirs: string[]): SourceFile[] {
  return dirs.flatMap((dir) =>
    readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
      .map((rel) => rel.split("\\").join("/"))
      .filter((rel) => /\.tsx?$/.test(rel) && !rel.endsWith(".test.ts") && !rel.includes("node_modules"))
      .map((rel) => ({ file: `${dir}/${rel}`, text: readFileSync(join(root, dir, rel), "utf8") })),
  );
}

const scanned = (sources: SourceFile[]): SourceFile[] => sources.filter(({ file }) => file !== SERVER_MODULE);

/** The files that import `./e2e-server`, wherever they sit. */
export const e2eServerCallers = (sources: SourceFile[]): string[] =>
  scanned(sources)
    .filter(({ text }) => IMPORTS_E2E_SERVER.test(text))
    .map(({ file }) => file)
    .sort();

/** One message per rule a file breaks, each starting with the file. Empty when every e2e server comes from CI_E2E_SERVER. */
export function e2eServerProblems(sources: SourceFile[]): string[] {
  return scanned(sources).flatMap(({ file, text }) => {
    const problems: string[] = [];
    const calls = [...text.matchAll(START_CALL)].length;
    const inline = [...text.matchAll(INLINE_START_CALL)].map((m) => m[1] ?? "");
    if (/\blaunchStandalone\(/.test(text)) problems.push(`${file}: calls launchStandalone; only startStandalone, which claims the port, may`);
    if (calls === 0 && SPAWNS_STANDALONE.test(text)) problems.push(`${file}: spawns the standalone server without startStandalone and ./e2e-server`);
    if (inline.length !== calls) problems.push(`${file}: passes startStandalone its options inline, so the scan can read them`);
    const e2e = inline.filter((args) => !PREVIEW_OPTIONS.test(args));
    if (e2e.length > 0 && !IMPORTS_E2E_SERVER.test(text)) problems.push(`${file}: starts an e2e server without importing ./e2e-server`);
    for (const args of e2e) {
      if (!args.includes("...CI_E2E_SERVER")) problems.push(`${file}: starts an e2e server without ...CI_E2E_SERVER`);
      else if (CI_E2E_OPTION_NAMES.some((name) => new RegExp(`\\b${name}\\b`).test(args))) problems.push(`${file}: overrides ${CI_E2E_OPTION_NAMES.join(" or ")} next to ...CI_E2E_SERVER`);
    }
    if (SUITE_DATABASE.test(text) && inline.some((args) => !/\bsharedDatabase: true\b/.test(args))) problems.push(`${file}: starts a second server on the suite's database; pass sharedDatabase: true, so it takes no email of the first`);
    if (inline.some((args) => OWNER_URL.test(args))) problems.push(`${file}: connects its server as the database owner; pass appUrl (or E2E_APP_DATABASE_URL)`);
    return problems;
  });
}
