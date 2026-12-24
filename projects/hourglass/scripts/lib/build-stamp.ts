// Stub with today's behaviour: a build is rebuilt only when there is none.
import { existsSync } from "node:fs";
import { join } from "node:path";

export const STAMP_FILE = join(".next", "standalone", "build-stamp.json");

export function needsBuild(root: string, log: (line: string) => void = console.log): boolean {
  if (existsSync(join(root, ".next", "standalone", "server.js"))) return false;
  log("rebuilding the standalone build: there is none");
  return true;
}

export function stampedBuild(_root: string, build: () => number): number {
  return build();
}
