// Child process for deploy-compose-path.test.ts: the real runningImage, swapApp, swapBack and applyLiveMemory against a
// stand-in compose target, with the recording `docker` stub first on PATH (tests/unit/fixtures/docker-stub-cli.ts).
// argv: <mode> <compose file> <project> <app> <stub state file> <stub log file>. Modes: clean | hostile | bad-target | read-image | preflight.
// Prints one `RESULT <json>` line.
// Exit 96: the harness is not isolated (the stub is not what `docker` resolves to, or a COMPOSE_*/DOCKER_* variable is set).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { type Server, createServer } from "node:http";
import { type AddressInfo } from "node:net";
import { applyLiveMemory } from "../../../scripts/lib/deploy/db-container";
import { type ComposeTarget, COMPOSE_FILE, composeArgs, runningImage, swapApp } from "../../../scripts/lib/deploy/docker";
import { run } from "../../../scripts/lib/deploy/exec";
import { swapBack } from "../../../scripts/lib/deploy/guard";
import { type OldAppTarget, preflightChecks, proveOldApp, readOldApp } from "../../../scripts/lib/deploy/old-app";
import { badTargets } from "./bad-targets";
import { hostileCases } from "./hostile-cases";
import { type ReadImageCase, readImageCases } from "./read-image-cases";

const [mode = "", file = "", project = "", app = "", stateFile = "", logFile = ""] = process.argv.slice(2);
const A = "a".repeat(12).padEnd(40, "0");
const B = "b".repeat(12).padEnd(40, "0");

function isolate(): void {
  const leaked = Object.keys(process.env).filter((k) => /^(COMPOSE_|DOCKER_)/.test(k));
  const ident = execFileSync("docker", ["__hgci_stub_ident__"], { encoding: "utf8" }).trim();
  if (leaked.length || ident !== "hgci-stub") {
    console.error(`not isolated: stub ident "${ident}", leaked ${leaked.join(",")}`);
    process.exit(96);
  }
}

const state = () => JSON.parse(readFileSync(stateFile, "utf8")) as { apps: Record<string, { id: string | null; image: string | null }>; dbs: Record<string, { id: string }> };
const hash = () => createHash("sha256").update(readFileSync(stateFile)).digest("hex");

/** `/api/health` reports the tag of the app image the stub currently holds, so a health check passes only after an allowed `up`. */
async function healthServer(): Promise<{ url: string; close: () => void }> {
  const server = createServer((_req, res) => {
    const image = state().apps[app]?.image ?? "";
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ status: "ok", version: image.split(":")[1] }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as { port: number };
  return { url: `http://127.0.0.1:${port}`, close: () => server.close() };
}

function target(url: string): ComposeTarget {
  return { kind: "compose", name: app, tagVar: "HGCI_TAG", url, publicUrl: url, probeUrls: [url], env: "ci-standin", compose: { file, project } };
}

const log = (m: string) => console.log(`  log: ${m}`);

async function clean(t: ComposeTarget) {
  const before = await runningImage(t);
  await swapApp(t, A, "  ");
  const onA = await runningImage(t);
  await swapApp(t, B, "  ");
  const back = await swapBack(t, A, log, "  ");
  const args = composeArgs(t);
  const memory = [await applyLiveMemory(args, "db-test", log), await applyLiveMemory(args, "db-test", log), await applyLiveMemory(args, "db-dev", log)];
  return { before, onA, back, memory };
}

async function hostile(t: ComposeTarget) {
  await swapApp(t, A, "  ");
  const s = state();
  const cases = hostileCases({ file, project, app, appId: s.apps[app]!.id!, dbId: s.dbs["db-dev"]!.id, realFile: COMPOSE_FILE });
  const results = [];
  for (const c of cases) {
    const h = hash();
    const r = await run("docker", c.argv);
    results.push({ name: c.name, code: r.code, err: r.err.trim(), stateUnchanged: h === hash() });
  }
  return results;
}

/** Each deploy function that takes a target must throw before it makes a single docker call when the target is wrong. */
async function badTarget() {
  const calls = () => (readFileSync(logFile, "utf8").match(/\n/g) ?? []).length;
  const fns = { swapApp: (t: ComposeTarget) => swapApp(t, A, ""), runningImage: (t: ComposeTarget) => runningImage(t) };
  const results = [];
  for (const c of badTargets(dirname(stateFile))) {
    for (const [fn, call] of Object.entries(fns)) {
      const before = calls();
      const message = await call(c.target).then(
        () => null,
        (e: unknown) => (e instanceof Error ? e.message : String(e)),
      );
      results.push({ name: c.name, fn, message, newCalls: calls() - before });
    }
  }
  return results;
}

const CLOSED = "http://127.0.0.1:1";
const outcome = <T>(p: Promise<T>) => p.catch((e: unknown) => ({ reason: e instanceof Error ? e.message : String(e) }));

/** Puts the stub in the case's state: its containers, its images and its fault. */
function arrange(c: Pick<ReadImageCase, "containers" | "images" | "fault">, service = app): void {
  const s = JSON.parse(readFileSync(stateFile, "utf8"));
  const made = c.containers.map((x, i) => ({ id: (0xc0000000 + i + (service === app ? 0 : 16)).toString(16).padStart(64, "0"), ...x }));
  for (const m of made) s.issued[m.id] = service;
  s.apps[service] = { ...(made[0] ?? { id: null, image: null }), seq: 0, more: made.slice(1) };
  s.images = c.images ?? c.containers.map((x) => x.image);
  s.fault = c.fault;
  writeFileSync(stateFile, JSON.stringify(s));
}

/**
 * CLK-281: runs `fn` with docker's time limits on a clock that only a hung stub moves, so a slow machine never reads as a
 * hung docker. Nothing runs out until the stub says it will not answer; the clock then moves by `ms`, so a call that was
 * given a longer limit than that stays unanswered and its case fails.
 */
async function onHangClock<T>(ms: number, fn: () => Promise<T>): Promise<T> {
  const real = AbortSignal.timeout;
  const limits: { ms: number; ctl: AbortController }[] = [];
  AbortSignal.timeout = (limit) => {
    const ctl = new AbortController();
    limits.push({ ms: limit, ctl });
    return ctl.signal;
  };
  const hanging = `${stateFile}.hanging`;
  const watch = setInterval(() => {
    if (!existsSync(hanging)) return;
    rmSync(hanging);
    for (const l of limits) if (l.ms <= ms) l.ctl.abort(new DOMException(`${l.ms} ms passed`, "TimeoutError"));
  }, 10);
  try {
    return await fn();
  } finally {
    clearInterval(watch);
    AbortSignal.timeout = real;
  }
}

async function readImage(t: ComposeTarget) {
  const listen = (host: string) => new Promise<Server>((r) => { const s = createServer().listen(0, host, () => r(s)); });
  const squatters = { ipv4: await listen("127.0.0.1"), ipv6: await listen("::1") };
  const portOf = (s: Server) => (s.address() as AddressInfo).port;
  const addresses = { ipv4: [`http://127.0.0.1:${portOf(squatters.ipv4)}`], ipv6: [CLOSED, `http://[::1]:${portOf(squatters.ipv6)}`], none: [CLOSED] };
  const results = [];
  for (const c of readImageCases) {
    arrange(c);
    const on: OldAppTarget = {
      app: { ...t, probeUrls: addresses[c.squatted ?? "none"] }, label: "stand-in production", db: { url: "", container: "db-test", dbName: "" },
      firstDeploy: c.firstDeploy === true, lastServed: c.lastServed ?? "",
    };
    const deps = { commitKnown: () => c.commitKnown !== false, facts: async () => ({ tables: c.tables ?? 12, recorded: c.recorded ?? 5 }), timeoutMs: c.timeoutMs };
    const ask = async () => ({ name: c.name, read: await readOldApp(on.app, c.timeoutMs), prove: await outcome(proveOldApp(on, deps)) });
    results.push(await (c.fault?.hang ? onHangClock(c.timeoutMs!, ask) : ask()));
  }
  for (const s of Object.values(squatters)) s.close();
  return results;
}

/** app-test runs an image nobody can place; production is fine. */
async function preflight(t: ComposeTarget) {
  const logged: string[] = [];
  const testing = { ...t, name: `${app}-t` };
  arrange({ containers: [{ image: "hourglass:latest" }] }, testing.name);
  arrange({ containers: [{ image: `hourglass:${A.slice(0, 12)}` }] });
  const prod: OldAppTarget = { app: { ...t, probeUrls: [CLOSED] }, label: "stand-in production", db: { url: "", container: "db-test", dbName: "" }, firstDeploy: false, lastServed: "" };
  const answer = await preflightChecks(testing, prod, (m) => logged.push(m), { commitKnown: () => true, facts: async () => ({ tables: 12, recorded: 5 }) });
  return { answer, logged };
}

const MODES: Record<string, (t: ComposeTarget) => Promise<unknown>> = { clean, hostile, "bad-target": badTarget, "read-image": readImage, preflight };

isolate();
const health = await healthServer();
try {
  const t = target(health.url);
  const result = await MODES[mode]!(t);
  console.log(`RESULT ${JSON.stringify(result)}`);
} finally {
  health.close();
}
