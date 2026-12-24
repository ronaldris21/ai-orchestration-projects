import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { type ComposeTarget, OldAppError, assertPortOwned, composeArgs, runningImage, swapApp, swapFailureHint, waitHealthyAll } from "../../scripts/lib/deploy/docker";
import { run, type RunResult } from "../../scripts/lib/deploy/exec";
import { claimPort, type PortClaim } from "../../scripts/lib/ports";

// CLK-181: production is published on 127.0.0.1 and [::1] (browsers dial [::1] first for *.localhost), and the deploy refuses
// to swap onto an address that something else holds. This runs the deploy code against real Docker on a stand-in compose
// project (hgci-<8 hex>, its own file outside the project, a claimed 33xx port): never app-test, never app-prod.
const A = "a".repeat(40);
const B = "b".repeat(40);
const dockerReady = spawnSync("docker", ["image", "inspect", "node:24-alpine"]).status === 0;
const SERVER = `require('http').createServer((q,r)=>{r.setHeader('content-type','application/json');r.end(JSON.stringify({status:'ok',version:process.env.V}))}).listen(3000,'0.0.0.0')`;

type StandIn = { target: ComposeTarget; file: string; project: string; claim: PortClaim; port: number };
const standIns: StandIn[] = [];
const squatters: Server[] = [];
const dirs: string[] = [];

async function standIn(publish: "both" | "ipv4"): Promise<StandIn> {
  const claim = await claimPort();
  const suffix = randomBytes(4).toString("hex");
  const project = `hgci-${suffix}`;
  const dir = mkdtempSync(join(tmpdir(), "hgci-squat-"));
  dirs.push(dir);
  const file = join(dir, "compose.yml");
  const ports = [`"127.0.0.1:${claim.port}:3000"`, ...(publish === "both" ? [`"[::1]:${claim.port}:3000"`] : [])].join(", ");
  writeFileSync(
    file,
    [
      `name: ${project}`,
      "services:",
      `  app-ci-${suffix}:`,
      "    image: node:24-alpine",
      "    profiles: [app]",
      `    labels: { hourglass.role: ci-standin, hourglass.owner-pid: "${process.pid}" }`,
      '    environment: { V: "${HGCI_TAG}" }',
      `    command: ["node", "-e", ${JSON.stringify(SERVER)}]`,
      `    ports: [${ports}]`,
      "",
    ].join("\n"),
  );
  const url = `http://127.0.0.1:${claim.port}`;
  const target: ComposeTarget = {
    kind: "compose", name: `app-ci-${suffix}`, tagVar: "HGCI_TAG", url, publicUrl: url,
    probeUrls: [url, `http://[::1]:${claim.port}`], env: "ci-standin", compose: { file, project },
  };
  const made = { target, file, project, claim, port: claim.port };
  standIns.push(made);
  return made;
}

async function squat(port: number, version?: string): Promise<void> {
  const server = createServer((_req, res) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ status: "ok", version }));
  });
  squatters.push(server);
  await new Promise<void>((resolve, reject) => server.once("error", reject).listen(port, "::1", resolve));
}

afterAll(async () => {
  for (const s of squatters) s.close();
  for (const s of standIns) {
    spawnSync("docker", ["compose", "-f", s.file, "-p", s.project, "--profile", "app", "down", "--remove-orphans"], { stdio: "ignore" });
    await s.claim.release();
  }
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const tag = (sha: string) => sha.slice(0, 12);

describe.skipIf(!dockerReady)("the production port guard on real Docker", () => {
  it("(a) a swap onto a dual-stack stand-in serves the new version on both families, and Docker's binding is ours", async () => {
    const s = await standIn("both");
    await swapApp(s.target, A, "");
    await waitHealthyAll(s.target, A, 30_000);
    for (const url of s.target.probeUrls) expect(((await (await fetch(`${url}/api/health`)).json()) as { version: string }).version).toBe(tag(A));
    await expect(assertPortOwned(s.target)).resolves.toBeUndefined();
  });

  it("(d) while it runs, nothing else can bind its [::1] address", async () => {
    const s = await standIn("both");
    await swapApp(s.target, A, "");
    await waitHealthyAll(s.target, A, 30_000);
    const attempt = new Promise<NodeJS.ErrnoException | null>((resolve) => {
      const other = createServer();
      squatters.push(other);
      other.once("error", (err: NodeJS.ErrnoException) => resolve(err));
      other.listen({ host: "::1", port: s.port }, () => resolve(null));
    });
    expect((await attempt)?.code).toBe("EADDRINUSE");
  });

  it("two containers and none running: the reader refuses to guess, and one swap leaves exactly one, running the named version (CLK-297)", async () => {
    const s = await standIn("ipv4");
    const compose = (...args: string[]) =>
      spawnSync("docker", ["compose", ...composeArgs(s.target), "--profile", "app", ...args], { encoding: "utf8", env: { ...process.env, HGCI_TAG: tag(A) } });
    const created = compose("create", "--scale", `${s.target.name}=2`, s.target.name);
    expect(created.status, created.stderr).toBe(0);
    await expect(runningImage(s.target)).rejects.toThrow(OldAppError);
    await expect(runningImage(s.target)).rejects.toThrow(/2 app-ci-\S+ containers, 0 of them running/);
    await swapApp(s.target, B, "");
    await waitHealthyAll({ ...s.target, probeUrls: [s.target.url] }, B, 30_000);
    expect(compose("ps", "--all", "--quiet", s.target.name).stdout.trim().split("\n")).toHaveLength(1);
  });

  it("(b) a swap onto an address another process holds fails with Docker's bind error, which the failure line names", async () => {
    const s = await standIn("both");
    await squat(s.port);
    const err = await swapApp(s.target, B, "").then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(Error);
    expect(swapFailureHint(err, s.port)).toBe(`[::1]:${s.port} is held by another process (lsof -nP -iTCP:${s.port} -sTCP:LISTEN)`);
  });

  it("(c) an IPv4-only stand-in leaves [::1] free, and a squatter that echoes its real health is still refused before any swap command", async () => {
    const s = await standIn("ipv4");
    await swapApp(s.target, A, "");
    await waitHealthyAll({ ...s.target, probeUrls: [s.target.url] }, A, 30_000);
    await expect(assertPortOwned(s.target)).resolves.toBeUndefined();

    await squat(s.port, tag(A));
    const squatted = await (await fetch(`http://[::1]:${s.port}/api/health`)).json();
    expect(squatted).toMatchObject({ status: "ok", version: tag(A) });

    const calls: string[][] = [];
    const recorder = (async (cmd: string, args: readonly string[]): Promise<RunResult> => {
      calls.push([...args]);
      return run(cmd, args);
    }) as typeof run;
    await expect(assertPortOwned(s.target, { run: recorder })).rejects.toThrow(/\[::1\]:\d+ is held by something other than app-ci-/);
    expect(calls.some((a) => a.includes("up"))).toBe(false);
    expect(calls.length).toBeGreaterThan(0);
  });
});
