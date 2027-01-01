import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { standIn } from "../../../tests/unit/fixtures/bad-targets";
import { classifyPortOwner, portBound, removeRegressionContainers, startThrowawayApp, swapFailureHint, sweepRegressionContainers, waitHealthyAll } from "./docker";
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
    expect(argv).toContain("-e EMAIL_TRANSPORT=mailbox");
    expect(argv).toContain("--memory 768m --memory-swap 768m");
    expect(argv).not.toContain("AUTH_RATE_LIMIT_PROFILE");
    const reh = fakeRun();
    await startThrowawayApp(SHA, REHEARSAL, `postgres://u:p@db-test:5432/${REHEARSAL}`, "rehearsal", { run: reh.run, claim });
    const old = reh.calls[0]!.join(" ");
    expect(old).toContain("--label hourglass.role=rehearsal");
    expect(old).toContain("-e APP_ENV=rehearsal");
    expect(old).toContain("-e NODE_ENV=production");
    expect(old).not.toContain("HOURGLASS_CSP");
    expect(old).not.toMatch(/BILLING_|STRIPE_/);
    expect(old).not.toContain("EMAIL_");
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

describe("classifyPortOwner", () => {
  it("is ours when Docker's own binding for the app holds the port, whatever a connect says", () => {
    expect(classifyPortOwner({ bound: true, connect: "accepted" })).toBe("ours");
    expect(classifyPortOwner({ bound: true, connect: "refused" })).toBe("ours");
  });

  it("is free when nothing is bound and the connect is refused", () => {
    expect(classifyPortOwner({ bound: false, connect: "refused" })).toBe("free");
  });

  it("is foreign when something we did not bind accepts the connect, whatever health it would report", () => {
    expect(classifyPortOwner({ bound: false, connect: "accepted" })).toBe("foreign");
  });

  it("is foreign when the connect fails any other way, so an unknown state never passes", () => {
    expect(classifyPortOwner({ bound: false, connect: "error" })).toBe("foreign");
  });
});

describe("portBound", () => {
  const ports = (entries: { HostIp: string; HostPort: string }[]) => JSON.stringify({ "3000/tcp": entries });

  it("sees the binding of the wanted family and port on a running container", () => {
    const both = ports([{ HostIp: "127.0.0.1", HostPort: "3200" }, { HostIp: "::1", HostPort: "3200" }]);
    expect(portBound(both, true, "::1", 3200)).toBe(true);
    expect(portBound(both, true, "127.0.0.1", 3200)).toBe(true);
  });

  it("does not see an IPv4-only container as holding ::1", () => {
    expect(portBound(ports([{ HostIp: "127.0.0.1", HostPort: "3200" }]), true, "::1", 3200)).toBe(false);
  });

  it("ignores another port, a stopped container, and output that is not the expected JSON", () => {
    expect(portBound(ports([{ HostIp: "::1", HostPort: "3201" }]), true, "::1", 3200)).toBe(false);
    expect(portBound(ports([{ HostIp: "::1", HostPort: "3200" }]), false, "::1", 3200)).toBe(false);
    expect(portBound("null", true, "::1", 3200)).toBe(false);
    expect(portBound("not json", true, "::1", 3200)).toBe(false);
  });
});

describe("swapFailureHint", () => {
  it("names the lsof command when Docker could not bind the port", () => {
    const err = new Error("`docker compose up` exited with 1: Error response from daemon: ports are not available: exposing port TCP [::1]:3200 -> [::]:0: listen tcp6 [::1]:3200: bind: address already in use");
    expect(swapFailureHint(err, 3200)).toBe("[::1]:3200 is held by another process (lsof -nP -iTCP:3200 -sTCP:LISTEN)");
  });

  it("also covers the IPv4 address", () => {
    expect(swapFailureHint(new Error("ports are not available: listen tcp4 127.0.0.1:3200: bind: address already in use"), 3200)).toBe(
      "127.0.0.1:3200 is held by another process (lsof -nP -iTCP:3200 -sTCP:LISTEN)",
    );
  });

  it("says nothing about other failures", () => {
    expect(swapFailureHint(new Error("no such image"), 3200)).toBeNull();
  });
});

describe("waitHealthyAll", () => {
  const servers: Server[] = [];
  afterEach(() => {
    for (const s of servers.splice(0)) s.close();
  });

  async function health(version: string): Promise<string> {
    const server = createServer((_req, res) => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ status: "ok", version }));
    });
    servers.push(server);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  }

  const sha = "abcdef012345".padEnd(40, "0");
  const target = (probeUrls: string[]) => ({ ...standIn(join(tmpdir(), "hgci-waitall")), probeUrls });

  it("passes when every family reports the new version", async () => {
    const a = await health("abcdef012345");
    const b = await health("abcdef012345");
    await expect(waitHealthyAll(target([a, b]), sha, 3000)).resolves.toBeUndefined();
  });

  it("fails when one family still reports the old version", async () => {
    const a = await health("abcdef012345");
    const old = await health("111111111111");
    await expect(waitHealthyAll(target([a, old]), sha, 1500)).rejects.toThrow(/not healthy on abcdef012345/);
  });
});
