import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Sprint 8 makes projects/<name> reusable templates. The helpers that create accounts, workspaces and resets must work
// for any product, so they may not know what Hourglass tracks.
const root = join(import.meta.dirname, "../../..");
const GENERIC = ["src/db/target-guard.ts", "src/db/seed/guard.ts", "src/db/seed/ids.ts", "src/db/seed/accounts.ts", "src/db/seed/reset.ts", "scripts/lib/personas.ts", "src/db/seed/lock.ts"];
const TIME_TRACKING = /\b(time[_ -]?entr\w*|timers?|billable|duration|projects?|tags?|clients|hourglass|clockify)\b/i;

describe("reusable seeding helpers", () => {
  it.each(GENERIC)("%s names no time-tracking concept", (file) => {
    const hits = readFileSync(join(root, file), "utf8")
      .split("\n")
      .map((line, i) => ({ line, n: i + 1 }))
      .filter(({ line }) => TIME_TRACKING.test(line));
    expect(hits).toEqual([]);
  });
});
