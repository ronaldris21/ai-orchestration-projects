import { describe, expect, it } from "vitest";
import { parseCdArgs } from "../command-args";
import { EPHEMERAL, LABEL, launchdPlist } from "./launchd";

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
    expect(parseCdArgs(["--unpin", "prod"])).toMatch(/^--unpin takes one of/);
  });

  it("reads --dry-run with --once and --unpin on its own", () => {
    expect(parseCdArgs(["--once", "--dry-run"])).toEqual({ once: true, dryRun: true });
    expect(parseCdArgs(["--dry-run"])).toMatch(/goes with --once/);
    expect(parseCdArgs(["--unpin", "production"])).toEqual({ once: false, unpin: "production" });
    expect(parseCdArgs(["--unpin", "production", "--once"])).toMatch(/takes no other arguments/);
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
    expect(EPHEMERAL.some((re) => re.test("/Users/x/.treehouse/repo-1/5/repo-5/projects/hourglass/"))).toBe(true);
    expect(EPHEMERAL.some((re) => re.test("/Users/x/repo/projects/hourglass/"))).toBe(false);
  });
});

