// CLK-343: the deploy rehearsal's temporary tree gets a committed dummy as its production settings, never the real file.
// Every file here is made up, in a temp folder.
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseEnv } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PRODUCTION_DUMMY, settingsForTree } from "../integration/helpers/rehearsal-settings";

const project = join(import.meta.dirname, "../..");
const dummy = readFileSync(join(project, PRODUCTION_DUMMY), "utf8");

describe("the production settings dummy", () => {
  it("names every variable of .env.example and no real host", () => {
    const vars = parseEnv(dummy);
    const example = parseEnv(readFileSync(join(project, ".env.example"), "utf8"));
    expect(dummy.split("\n")[0]).toMatch(/^# .*dummy/i);
    expect(Object.keys(vars).sort()).toEqual(Object.keys(example).sort());
    for (const name of ["DATABASE_URL", "APP_URL", "BETTER_AUTH_URL"]) expect(new URL(vars[name]!).hostname, name).toBe("production.invalid");
    expect(dummy).not.toMatch(/localhost|127\.0\.0\.1|\[::1\]/);
  });
});

describe("settingsForTree", () => {
  let base: string;
  let root: string;
  let tree: string;
  const write = (path: string, text: string) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  };
  beforeEach(() => {
    base = mkdtempSync(join(tmpdir(), "clk343-tree-"));
    root = join(base, "root");
    tree = join(base, "tree");
    mkdirSync(tree);
    for (const env of ["development", "testing", "production"]) write(join(root, `.env.${env}`), `MADE_UP=${env}\n`);
    mkdirSync(dirname(join(root, PRODUCTION_DUMMY)), { recursive: true });
    copyFileSync(join(project, PRODUCTION_DUMMY), join(root, PRODUCTION_DUMMY));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(base, { recursive: true, force: true });
  });

  it("the rehearsal tree gets the dummy, and it isn't a link", () => {
    settingsForTree(root, tree);
    expect(lstatSync(join(tree, ".env.production")).isSymbolicLink()).toBe(false);
    expect(readFileSync(join(tree, ".env.production"), "utf8")).toBe(dummy);
    for (const env of ["development", "testing"]) expect(lstatSync(join(tree, `.env.${env}`)).isSymbolicLink(), env).toBe(true);
  });

  it.each([
    ["a file", (at: string) => write(at, "MADE_UP=kept\n")],
    ["a link", (at: string) => symlinkSync(join(root, ".env.production"), at)],
    ["a link to nothing", (at: string) => symlinkSync(join(base, "nowhere"), at)],
  ])("COPYFILE_EXCL: %s that is already there is never replaced or written through", (_name, make) => {
    make(join(tree, ".env.production"));
    expect(() => settingsForTree(root, tree)).toThrow(/EEXIST/);
    expect(readFileSync(join(root, ".env.production"), "utf8")).toBe("MADE_UP=production\n");
  });

  it("refuses a tree outside the temporary folder, so a slot or the main checkout never gets the dummy", () => {
    mkdirSync(join(base, "tmp"));
    vi.stubEnv("TMPDIR", join(base, "tmp"));
    expect(() => settingsForTree(root, tree)).toThrow(/outside the temporary folder/);
    expect(() => lstatSync(join(tree, ".env.production"))).toThrow(/ENOENT/);
  });
});
