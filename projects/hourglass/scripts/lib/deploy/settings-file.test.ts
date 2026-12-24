import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PRODUCTION_DUMMY } from "../../../tests/integration/helpers/rehearsal-settings";
import { settingsRefusal } from "./settings-file";

// Made-up files in a temp folder: no test reads a real settings file.
const OLD = "BETTER_AUTH_SECRET=made-up-old\n";
const NEW = "BETTER_AUTH_SECRET=made-up-new\n";
const CD = "/elsewhere/cd/worktrees/production/projects/app";

describe("settingsRefusal: this checkout's production settings against the main checkout's (CLK-297)", () => {
  let dir: string;
  const file = (name: string, text?: string) => {
    const path = join(dir, name);
    if (text !== undefined) writeFileSync(path, text);
    return path;
  };
  beforeAll(() => void (dir = mkdtempSync(join(tmpdir(), "hourglass-settings-"))));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("accepts equal files, and the main checkout itself", () => {
    const shared = file("shared", NEW);
    expect(settingsRefusal(file("same", NEW), shared, CD)).toBeNull();
    expect(settingsRefusal(shared, shared, CD)).toBeNull();
  });

  it.each([
    ["a different file", "stale", OLD],
    ["no file", "absent", undefined],
  ])("refuses %s here: CD's folder first, then the owner's copy line, and neither a value nor a hash", (_name, name, text) => {
    const shared = file("shared", NEW);
    const here = file(name, text);
    const refusal = settingsRefusal(here, shared, CD);
    expect(refusal).toBe(
      `this checkout's .env.production is not the main checkout's, so it may carry an old secret. Run this from CD's production folder: '${CD}'. ` +
        `If that folder does not exist, or you are already in it, the owner runs this in their own terminal: cp '${shared}' '${here}'`,
    );
    expect(refusal?.replaceAll(dir, "")).not.toMatch(/made-up|[0-9a-f]{12}/);
  });

  it("refuses a checkout that holds the dummy (CLK-343)", () => {
    const dummy = join(import.meta.dirname, "../../..", PRODUCTION_DUMMY);
    expect(settingsRefusal(dummy, file("shared", NEW), CD)).toMatch(/is not the main checkout's/);
  });

  it("offers no copy when the main checkout has no file", () => {
    const refusal = settingsRefusal(file("same", NEW), file("nowhere"), CD);
    expect(refusal).toBe("the main checkout has no .env.production; the owner restores it");
  });
});
