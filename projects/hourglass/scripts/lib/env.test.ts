import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { toJson } from "../hg/output";
import { knownSecrets } from "../hg/secrets";
import { loopbackDatabaseUrl, maskSecrets, migrationBlockedReason, settingsFolders, settingsSecrets } from "./env";

describe("maskSecrets", () => {
  it("hides the password in postgres URLs", () => {
    const out = maskSecrets("DATABASE_URL=postgres://hourglass:s3cr3t-pw@localhost:54322/db ok", []);
    expect(out).toBe("DATABASE_URL=postgres://hourglass:***@localhost:54322/db ok");
    expect(out).not.toContain("s3cr3t-pw");
  });

  it("hides postgresql:// URLs and several per line", () => {
    const out = maskSecrets("a postgresql://u:p1@h/d b postgres://v:p2@h/e", []);
    expect(out).toBe("a postgresql://u:***@h/d b postgres://v:***@h/e");
  });

  it("hides known secret values wherever they appear", () => {
    expect(maskSecrets("token=abcdef123456 end", ["abcdef123456"])).toBe("token=*** end");
  });
});

// A made-up repository: the main checkout holds the only production file and a linked worktree stands for the slot.
describe("masking where the checkout has no production settings (CLK-343)", () => {
  let base: string;
  let main: string;
  let slot: string;
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { cwd, stdio: "pipe" });

  beforeAll(() => {
    base = realpathSync(mkdtempSync(join(tmpdir(), "clk343-folders-")));
    const repo = join(base, "main");
    main = join(repo, "projects", "app");
    slot = join(base, "slot", "projects", "app");
    mkdirSync(main, { recursive: true });
    writeFileSync(join(main, "package.json"), "{}\n");
    git(repo, "init", "--quiet");
    git(repo, "add", ".");
    git(repo, "commit", "--quiet", "-m", "fixture");
    git(repo, "worktree", "add", "--quiet", "--detach", join(base, "slot"));
    writeFileSync(join(main, ".env.production"), "POSTGRES_PASSWORD=made-up-main-pw\nBETTER_AUTH_SECRET=made-up-main-auth\n");
  });
  afterAll(() => rmSync(base, { recursive: true, force: true }));

  it("hg and maskSecrets hide a value that only the main checkout's file has", () => {
    const text = "auth=made-up-main-auth pw=made-up-main-pw";
    expect(maskSecrets(text, settingsSecrets(slot))).toBe("auth=*** pw=***");
    expect(toJson({ ok: true, command: "snapshot", aria: text }, knownSecrets(slot, {}))).not.toContain("made-up-main");
    expect(readdirSync(slot)).toEqual(["package.json"]);
  });

  it("reads this checkout's folder and the main checkout's, once when they are the same", () => {
    expect(settingsFolders(slot)).toEqual([slot, main]);
    expect(settingsFolders(main)).toEqual([main]);
  });

  it("reads only itself in a folder with no git", () => {
    const plain = join(base, "plain");
    mkdirSync(plain);
    expect(settingsFolders(plain)).toEqual([plain]);
  });
});

describe("migrationBlockedReason", () => {
  it("allows development and testing", () => {
    expect(migrationBlockedReason("development", {})).toBeNull();
    expect(migrationBlockedReason("testing", {})).toBeNull();
  });

  it("blocks production unless the deploy pipeline set HOURGLASS_DEPLOY=1", () => {
    expect(migrationBlockedReason("production", {})).toMatch(/deploy pipeline/);
    expect(migrationBlockedReason("production", { HOURGLASS_DEPLOY: "1" })).toBeNull();
  });
});

describe("loopbackDatabaseUrl", () => {
  it.each([
    ["with credentials", "postgres://hourglass:pw@localhost:54322/db", "postgres://hourglass:pw@127.0.0.1:54322/db"],
    ["postgresql scheme, upper-case host", "postgresql://u:p@LOCALHOST:5432/d?sslmode=disable", "postgresql://u:p@127.0.0.1:5432/d?sslmode=disable"],
    ["no credentials, no port", "postgres://localhost/db", "postgres://127.0.0.1/db"],
    ["a percent-encoded password is kept byte for byte", "postgres://u:p%40ss%2Flocalhost@localhost:1/d", "postgres://u:p%40ss%2Flocalhost@127.0.0.1:1/d"],
  ])("dials the IPv4 loopback address instead of localhost: %s", (_name, input, expected) => {
    expect(loopbackDatabaseUrl(input)).toBe(expected);
  });

  it.each([
    ["an IP literal", "postgres://u:p@127.0.0.1:54322/db"],
    ["IPv6 loopback", "postgres://u:p@[::1]:54322/db"],
    ["a compose service name", "postgres://u:p@db-test:5432/db"],
    ["a host that only starts with localhost", "postgres://u:p@localhost.example:5432/db"],
    ["localhost only in the path", "postgres://u:p@db-test:5432/localhost"],
    ["localhost only in a query parameter", "postgres://u:p@db-test:5432/db?application_name=localhost"],
    ["not a postgres URL", "http://localhost:3000"],
  ])("leaves %s alone", (_name, input) => {
    expect(loopbackDatabaseUrl(input)).toBe(input);
  });
});
