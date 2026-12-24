// pnpm csp:report --env testing|production [--probe] (CLK-168, docs/operations.md "Script CSP"): the soak evidence.
// Reads `docker logs --timestamps` of the running app container, groups its `csp_violation` lines, writes a per-container
// snapshot under .ai-setup/runs/csp-soak/ and prints the coverage over every snapshot of that env. With --probe it first
// posts one synthetic report on a path unique to this run and requires that exact line to appear: the positive control,
// so "0 violations" can't mean "reporting is broken". Read-only apart from that POST to the public endpoint.
import { randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CSP_PROBE_PREFIX, CSP_REPORT_PATH } from "../src/lib/csp";
import { APP, type AppService, composeArgs } from "./lib/deploy/docker";
import { run } from "./lib/deploy/exec";
import { sharedProjectDir } from "./lib/deploy/pipeline";
import { coverage, type SoakSnapshot, summarize } from "./lib/csp-soak";
import { maskSecrets } from "./lib/env";

const SERVICE: Record<SoakSnapshot["env"], AppService> = { testing: "app-test", production: "app-prod" };
const PROBE_WAIT_MS = 5_000;

export type Target = { env: SoakSnapshot["env"]; container: string; url: string };

async function docker(args: string[]): Promise<string> {
  const r = await run("docker", args);
  if (r.code !== 0) throw new Error(`docker ${args[0]} failed: ${maskSecrets(r.err.slice(0, 300))}`);
  return r.out;
}

export async function findTarget(env: SoakSnapshot["env"]): Promise<Target> {
  const app = APP[SERVICE[env]];
  const ps = await docker(["compose", ...composeArgs(app), "--profile", "app", "ps", "--all", "--quiet", app.name]);
  const container = ps.trim().split("\n")[0];
  if (!container) throw new Error(`no ${app.name} container is running`);
  return { env, container, url: app.url };
}

async function logLines(container: string, since: string): Promise<string[]> {
  const r = await run("docker", ["logs", "--timestamps", "--since", since, container]);
  if (r.code !== 0) throw new Error(`docker logs failed: ${maskSecrets(r.err.slice(0, 300))}`);
  return `${r.out}\n${r.err}`.split("\n").filter(Boolean).sort();
}

async function postProbe(url: string, probePath: string): Promise<void> {
  const body = { "csp-report": { "document-uri": `${url}${probePath}`, "effective-directive": "script-src-elem", "blocked-uri": "inline", disposition: "report" } };
  const res = await fetch(`${url}${CSP_REPORT_PATH}`, { method: "POST", headers: { "content-type": "application/csp-report" }, body: JSON.stringify(body) });
  if (res.status !== 204) throw new Error(`the probe POST to ${CSP_REPORT_PATH} answered ${res.status}, not 204`);
}

/** One container's snapshot. With `probe`, waits up to 5 s for this run's own probe line before summarizing. */
export async function collect(target: Target, probe: boolean): Promise<SoakSnapshot> {
  const [startedAt, image] = (await docker(["inspect", "--format", "{{.State.StartedAt}}|{{.Config.Image}}", target.container])).trim().split("|");
  if (!startedAt || !image) throw new Error("docker inspect returned no StartedAt or image");
  const probePath = probe ? `${CSP_PROBE_PREFIX}${randomBytes(4).toString("hex")}` : null;
  if (probePath) await postProbe(target.url, probePath);
  const meta = { env: target.env, container: target.container.slice(0, 12), image, startedAt };
  const deadline = Date.now() + PROBE_WAIT_MS;
  for (;;) {
    const snapshot = summarize(await logLines(target.container, startedAt), meta, probePath);
    if (snapshot.probe !== "missing" || Date.now() >= deadline) return snapshot;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

const snapshotDir = () => join(sharedProjectDir(), ".ai-setup", "runs", "csp-soak");

function saveAndLoad(snapshot: SoakSnapshot): SoakSnapshot[] {
  const dir = snapshotDir();
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${snapshot.env}-${snapshot.container}.json`), `${JSON.stringify(snapshot, null, 2)}\n`);
  return readdirSync(dir)
    .filter((f) => f.startsWith(`${snapshot.env}-`) && f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as SoakSnapshot);
}

function printGroups(title: string, groups: SoakSnapshot["firstParty"]) {
  console.log(maskSecrets(`  ${title}: ${groups.reduce((n, g) => n + g.lines, 0)} line(s) in ${groups.length} group(s)`));
  for (const g of groups) console.log(maskSecrets(`    ${g.lines}x (+${g.dropped} dropped) ${g.directive} ${g.disposition} blocked=${g.blocked} source=${g.source} host=${g.host ?? "-"} path=${g.path}`));
}

function parseArgs(argv: readonly string[]): { env: SoakSnapshot["env"]; probe: boolean } {
  const i = argv.indexOf("--env");
  const env = argv[i + 1];
  if (i < 0 || (env !== "testing" && env !== "production")) throw new Error("usage: pnpm csp:report --env testing|production [--probe]");
  return { env, probe: argv.includes("--probe") };
}

async function main(): Promise<number> {
  const { env, probe } = parseArgs(process.argv.slice(2));
  const snapshot = await collect(await findTarget(env), probe);
  const all = saveAndLoad(snapshot);
  console.log(maskSecrets(`${env} ${snapshot.container} ${snapshot.image}  retained log ${snapshot.from} → ${snapshot.until}`));
  printGroups("first-party", snapshot.firstParty);
  printGroups("noise (extensions)", snapshot.noise);
  console.log(`  droppedGlobal=${snapshot.droppedGlobal} probe=${snapshot.probe}`);
  const c = coverage(all);
  console.log(`${env} coverage over ${new Set(all.map((s) => s.container)).size} container(s): ${c.hours.toFixed(1)} h, first-party ${c.firstParty}, droppedGlobal ${c.droppedGlobal}, unprobed ${c.unprobed} → ${c.clean ? "clean" : "NOT clean"}`);
  const thisClean = snapshot.firstParty.length === 0 && snapshot.droppedGlobal === 0 && (!probe || snapshot.probe === "ok");
  console.log(thisClean ? "this snapshot: clean" : "this snapshot: NOT clean");
  return thisClean ? 0 : 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().then(
    (code) => process.exit(code),
    (err) => {
      console.error(maskSecrets(err instanceof Error ? err.message : String(err)));
      process.exit(1);
    },
  );
}
