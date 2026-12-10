import { describe, expect, it } from "vitest";
import { removeRegressionContainers, startThrowawayApp, sweepRegressionContainers } from "./docker";
import type { RunResult } from "./exec";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const CI = "ci_1733500000000_abc123";
const REHEARSAL = "rehearsal_0123456789ab_1733500000000_abc123";
const ok = (out = ""): RunResult => ({ code: 0, out, err: "" });
const claim = async () => ({ port: 3333, release: async () => {} });

type Call = string[];
function fakeRun(answer: (args: string[]) => RunResult | Error = () => ok()) {
  const calls: Call[] = [];
  const run = (async (_cmd: string, args: readonly string[]) => {
    calls.push([...args]);
    const a = answer([...args]);
    if (a instanceof Error) throw a;
    return a;
  }) as never;
  return { run, calls };
}

describe("startThrowawayApp", () => {
  it("refuses an in-network URL that is not db-test, not the named database, or carries a query, fragment or %", async () => {
    const { run, calls } = fakeRun();
    const deps = { run, claim };
    for (const url of [
      `postgres://u:p@db-prod:5432/${CI}`,
      `postgres://u:p@db-test:5432/${CI}?host=db-prod`,
      `postgres://u:p@db-test:5432/${CI}#x`,
      `postgres://u:p@db-test:5432/%63i_1733500000000_abc123`,
      `postgres://u:p@db-test:5432/hourglass_test`,
      `postgres://u:p@db-test:5432/${REHEARSAL}`,
    ]) {
      await expect(startThrowawayApp(SHA, CI, url, "regression", deps)).rejects.toThrow(/refusing/);
    }
    await expect(startThrowawayApp(SHA, CI, `postgres://u:p@db-test:5432/${CI}`, "rehearsal", deps)).rejects.toThrow(/refusing/);
    expect(calls).toEqual([]);
  });

  it("starts a regression container with its labels, APP_ENV=e2e and a memory limit; the rehearsal kind has none and runs as production does", async () => {
    const reg = fakeRun();
    await startThrowawayApp(SHA, CI, `postgres://u:p@db-test:5432/${CI}`, "regression", { run: reg.run, claim });
    const argv = reg.calls[0]!.join(" ");
    expect(argv).toContain("--label hourglass.role=regression");
    expect(argv).toContain(`--label hourglass.owner-pid=${process.pid}`);
    expect(argv).toContain("-e APP_ENV=e2e");
    expect(argv).toContain("--memory 768m --memory-swap 768m");
    expect(argv).not.toContain("AUTH_RATE_LIMIT_PROFILE");
    const reh = fakeRun();
    await startThrowawayApp(SHA, REHEARSAL, `postgres://u:p@db-test:5432/${REHEARSAL}`, "rehearsal", { run: reh.run, claim });
    const old = reh.calls[0]!.join(" ");
    expect(old).toContain("--label hourglass.role=rehearsal");
    expect(old).toContain("-e APP_ENV=rehearsal");
    expect(old).toContain("-e NODE_ENV=production");
    expect(old).not.toContain("HOURGLASS_CSP");
    expect(old).not.toContain("--memory");
  });

  it("when docker run is stopped (rejects), its own rm --force runs inside inRecovery and the error is rethrown", async () => {
    const stop = new Error("deploy lock lost");
    let depth = 0;
    const seen: { args: string; depth: number }[] = [];
    const run = (async (_c: string, args: readonly string[]) => {
      seen.push({ args: args.join(" "), depth });
      if (args[0] === "run" && depth === 0) throw stop;
      return ok();
    }) as never;
    const inRecovery = (async (fn: () => Promise<unknown>) => {
      depth++;
      try {
        return await fn();
      } finally {
        depth--;
      }
    }) as never;
    await expect(startThrowawayApp(SHA, CI, `postgres://u:p@db-test:5432/${CI}`, "regression", { run, claim, inRecovery })).rejects.toBe(stop);
    const rm = seen.find((s) => s.args.startsWith("rm --force"));
    expect(rm).toBeDefined();
    expect(rm?.depth).toBe(1);
    expect(rm?.args).toMatch(/^rm --force hourglass-regression-0123456789ab-[0-9a-f]{6}$/);
  });
});

describe("removeRegressionContainers and sweepRegressionContainers", () => {
  it("lists this pid's containers by label only, removes them by id, and returns the count", async () => {
    const f = fakeRun((a) => (a[0] === "ps" ? ok("id1\nid2\n") : ok()));
    expect(await removeRegressionContainers(4242, { run: f.run })).toBe(2);
    expect(f.calls[0]).toEqual(["ps", "-aq", "--filter", "label=hourglass.role=regression", "--filter", "label=hourglass.owner-pid=4242"]);
    expect(f.calls[1]).toEqual(["rm", "--force", "id1", "id2"]);
  });

  it("runs no rm when nothing matches", async () => {
    const f = fakeRun();
    expect(await removeRegressionContainers(4242, { run: f.run })).toBe(0);
    expect(f.calls).toHaveLength(1);
  });

  it("sweeps only containers whose owner pid is dead", async () => {
    const f = fakeRun((a) => (a[0] === "ps" ? ok(`live ${process.pid}\ndead 2147483646\nnolabel \n`) : ok()));
    expect(await sweepRegressionContainers({ run: f.run })).toBe(2);
    expect(f.calls[1]).toEqual(["rm", "--force", "dead", "nolabel"]);
    expect(f.calls.flat().join(" ")).not.toMatch(/db-prod|app-prod|clockify/);
  });
});
