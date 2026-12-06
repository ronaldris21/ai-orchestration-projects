import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { projectDirAt } from "./project-dir";

let top = "";
let beforeRename = "";
let afterRename = "";
const g = (...args: string[]) => execFileSync("git", args, { cwd: top }).toString().trim();

beforeAll(() => {
  top = mkdtempSync(join(tmpdir(), "project-dir-"));
  g("init", "-q", "-b", "main");
  mkdirSync(join(top, "projects/clockify"), { recursive: true });
  mkdirSync(join(top, "projects/other"), { recursive: true });
  writeFileSync(join(top, "projects/clockify/package.json"), JSON.stringify({ name: "hourglass" }));
  writeFileSync(join(top, "projects/other/package.json"), JSON.stringify({ name: "other" }));
  g("add", "-A");
  g("-c", "user.name=t", "-c", "user.email=t@example.test", "commit", "-q", "-m", "before");
  beforeRename = g("rev-parse", "HEAD");
  renameSync(join(top, "projects/clockify"), join(top, "projects/hourglass"));
  g("add", "-A");
  g("-c", "user.name=t", "-c", "user.email=t@example.test", "commit", "-q", "-m", "rename");
  afterRename = g("rev-parse", "HEAD");
});
afterAll(() => rmSync(top, { recursive: true, force: true }));

it("finds the project under its old folder at a commit from before the rename", () => {
  expect(projectDirAt(top, beforeRename, "projects/hourglass", "hourglass")).toBe("projects/clockify");
});

it("keeps the current folder when the commit already has it", () => {
  expect(projectDirAt(top, afterRename, "projects/hourglass", "hourglass")).toBe("projects/hourglass");
});

it("refuses when no folder holds the package", () => {
  expect(() => projectDirAt(top, beforeRename, "projects/hourglass", "missing")).toThrow(/no folder holds package "missing"/);
});
