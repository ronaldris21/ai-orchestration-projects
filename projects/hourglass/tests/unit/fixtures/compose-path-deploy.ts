// Child process for deploy-compose-path.test.ts: the real runningImage, swapApp, swapBack and applyLiveMemory against a
// stand-in compose target, with the recording `docker` stub first on PATH (tests/unit/fixtures/docker-stub-cli.ts).
// argv: <mode> <compose file> <project> <app> <stub state file>. Modes: clean | hostile. Prints one `RESULT <json>` line.
// Exit 96: the harness is not isolated (the stub is not what `docker` resolves to, or a COMPOSE_*/DOCKER_* variable is set).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { applyLiveMemory } from "../../../scripts/lib/deploy/db-container";
import { COMPOSE_FILE, type AppTarget, runningImage, swapApp } from "../../../scripts/lib/deploy/docker";
import { run } from "../../../scripts/lib/deploy/exec";
import { swapBack } from "../../../scripts/lib/deploy/guard";
import { hostileCases } from "./hostile-cases";

const [mode = "", file = "", project = "", app = "", stateFile = ""] = process.argv.slice(2);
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

function target(url: string): AppTarget {
  return { kind: "compose", name: app, tagVar: "HGCI_TAG", url, env: "ci-standin", compose: { file, project } } as unknown as AppTarget;
}

const log = (m: string) => console.log(`  log: ${m}`);

async function clean(t: AppTarget) {
  const before = await runningImage(t);
  await swapApp(t, A, "  ");
  const onA = await runningImage(t);
  await swapApp(t, B, "  ");
  const back = await swapBack(t, A, log, "  ");
  const args = ["-f", file, "-p", project];
  const memory = [await applyLiveMemory(args, "db-test", log), await applyLiveMemory(args, "db-test", log), await applyLiveMemory(args, "db-dev", log)];
  return { before, onA, back, memory };
}

async function hostile(t: AppTarget) {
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

isolate();
const health = await healthServer();
try {
  const t = target(health.url);
  const result = mode === "hostile" ? await hostile(t) : await clean(t);
  console.log(`RESULT ${JSON.stringify(result)}`);
} finally {
  health.close();
}
