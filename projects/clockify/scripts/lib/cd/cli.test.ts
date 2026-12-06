import { describe, expect, it } from "vitest";
import { EPHEMERAL, LABEL, launchdPlist } from "./launchd";
import { parseCdArgs } from "./run";
import { checkoutMode, worktreeHolding } from "./worktree";

describe("parseCdArgs", () => {
  it("reads --once, --retry and repeated --only", () => {
    expect(parseCdArgs(["--once", "--only", "development", "--only", "testing", "--retry"])).toEqual({
      once: true,
      retry: true,
      only: ["development", "testing"],
    });
    expect(parseCdArgs([])).toEqual({ once: false });
  });

  it("takes only the three fixed environment names", () => {
    expect(parseCdArgs(["--only", "staging"])).toMatch(/^--only takes one of production, testing, development/);
    expect(parseCdArgs(["--only"])).toMatch(/not ""$/);
    expect(parseCdArgs(["--branch", "evil"])).toBe("unknown argument --branch");
  });
});

describe("launchdPlist", () => {
  const plist = launchdPlist({
    label: LABEL,
    node: "/opt/node/bin/node",
    tsxCli: "/repo/p/node_modules/tsx/dist/cli.mjs",
    root: "/repo/p & co",
    path: "/opt/node/bin:/usr/bin",
    logFile: "/repo/p/.ai-setup/runs/cd/launchd.log",
  });

  it("runs the cd loop from the project with tsx, kept alive and throttled", () => {
    expect(plist).toContain(`<string>${LABEL}</string>`);
    expect(plist).toMatch(/<string>\/opt\/node\/bin\/node<\/string>\s+<string>[^<]+cli\.mjs<\/string>\s+<string>scripts\/pipeline\.ts<\/string>\s+<string>cd<\/string>/);
    expect(plist).toMatch(/<key>KeepAlive<\/key>\s+<true\/>/);
    expect(plist).toMatch(/<key>ThrottleInterval<\/key>\s+<integer>60<\/integer>/);
  });

  it("escapes XML in paths", () => {
    expect(plist).toContain("<string>/repo/p &amp; co</string>");
  });

  it("knows which install locations get reset under it", () => {
    expect(EPHEMERAL.some((re) => re.test("/Users/x/.treehouse/repo-1/5/repo-5/projects/clockify/"))).toBe(true);
    expect(EPHEMERAL.some((re) => re.test("/Users/x/repo/projects/clockify/"))).toBe(false);
  });
});

describe("CD worktree checkout", () => {
  const porcelain = [
    "worktree /repo\nHEAD 111\nbranch refs/heads/main",
    "worktree /pool/2\nHEAD 222\nbranch refs/heads/dev",
    "worktree /cd/worktrees/testing\nHEAD 333\nbranch refs/heads/testing",
    "worktree /pool/7\nHEAD 444\ndetached",
  ].join("\n\n");

  it("finds which other worktree holds a branch", () => {
    expect(worktreeHolding(porcelain, "main", "/cd/worktrees/production")).toBe("/repo");
    expect(worktreeHolding(porcelain, "testing", "/cd/worktrees/testing")).toBeNull();
    expect(worktreeHolding(porcelain, "test", "/x")).toBeNull();
  });

  it("takes the release branch when it is free, so CLK-2's gate sees HEAD on it", () => {
    expect(checkoutMode({ branch: "testing", heldElsewhere: null, localExists: false, localIsAncestor: false })).toEqual({ mode: "branch" });
    expect(checkoutMode({ branch: "testing", heldElsewhere: null, localExists: true, localIsAncestor: true })).toEqual({ mode: "branch" });
  });

  it("never moves a branch another worktree has checked out", () => {
    expect(checkoutMode({ branch: "main", heldElsewhere: "/repo", localExists: true, localIsAncestor: true })).toEqual({ mode: "detached", reason: "main is checked out in /repo" });
  });

  it("never drops local commits that are not on the tip", () => {
    expect(checkoutMode({ branch: "testing", heldElsewhere: null, localExists: true, localIsAncestor: false }).mode).toBe("refuse");
  });
});
