// pnpm mem <sample|check|probe> (CLK-68, docs/operations.md → "Memory guards"). Read-only towards every environment:
// sample reads `docker stats`; check reads `docker inspect`, `ps` and `compose config` and runs a read-only `cat /proc` in
// db-prod; probe runs its own throwaway, capped container.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { composeConfig, composeContainer, describe, desiredService, liveDrift, parseMemUsage, recreateDrift, runningSettings } from "./lib/deploy/db-container";
import { sharedProjectDir } from "./lib/cd/exec";
import { run } from "./lib/deploy/exec";
import { PROJECT_ROOT, maskSecrets } from "./lib/env";

export const COMPOSE_ARGS = ["-f", join(PROJECT_ROOT, "infra", "docker-compose.yml"), "-f", join(PROJECT_ROOT, "infra", "docker-compose.app-dev.yml")];
export const SERVICES = ["db-dev", "db-test", "db-prod", "app-dev", "app-test", "app-prod"] as const;
const MiB = 1024 * 1024;

export type Sample = { time: string; name: string; bytes: number };

/** `docker stats --no-stream --format '{{.Name}}\t{{.MemUsage}}'` lines → samples. */
export function parseStats(text: string, time: string): Sample[] {
  return text
    .split("\n")
    .filter((l) => /\t\s*[\d.]+\s*[kKmMgG]?i?B\b/.test(l)) // a starting or stopping container shows "-- / --"
    .map((l) => {
      const [name, usage] = l.split("\t") as [string, string];
      return { time, name: name.trim(), bytes: parseMemUsage(usage) };
    });
}

/** Highest use per container, in MiB (rounded up). */
export function peaks(samples: readonly Sample[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const s of samples) out.set(s.name, Math.max(out.get(s.name) ?? 0, Math.ceil(s.bytes / MiB)));
  return out;
}

async function sample(seconds: number): Promise<number> {
  const dir = join(sharedProjectDir(), ".ai-setup", "runs", "mem");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${new Date().toISOString().replace(/[:.]/g, "-")}.tsv`);
  const all: Sample[] = [];
  const end = Date.now() + seconds * 1000;
  do {
    const r = await run("docker", ["stats", "--no-stream", "--format", "{{.Name}}\t{{.MemUsage}}"]);
    if (r.code === 0) all.push(...parseStats(r.out, new Date().toISOString()));
    writeFileSync(file, ["time\tcontainer\tMiB", ...all.map((s) => `${s.time}\t${s.name}\t${(s.bytes / MiB).toFixed(1)}`)].join("\n") + "\n");
    await new Promise((res) => setTimeout(res, 5000));
  } while (Date.now() < end);
  const times = new Set(all.map((s) => s.time)).size;
  console.log(`${times} samples over ${seconds}s → ${file}`);
  for (const [name, max] of [...peaks(all)].sort()) if (name.startsWith("clockify-")) console.log(`${name.padEnd(24)} max ${max} MiB`);
  const others = [...peaks(all)].filter(([n]) => !n.startsWith("clockify-")).length;
  console.log(`(${others} other containers sampled too; see the TSV)`);
  return 0;
}

/** Per-process oom_score_adj inside a container (read only); [] when it can't be read. */
async function processAdjs(container: string): Promise<number[]> {
  const r = await run("docker", ["exec", container, "sh", "-c", "cat /proc/[0-9]*/oom_score_adj 2>/dev/null"]);
  return r.out.split("\n").filter((l) => /^-?\d+$/.test(l.trim())).map(Number);
}

/** db-dev and db-test are never recreated (memory is applied live), so their recreate-only fields are a note, not a failure. */
const LIVE_ONLY = new Set(["db-dev", "db-test"]);

/** One service's verdict against compose. */
async function checkService(config: unknown, service: string): Promise<{ line: string; ok: boolean }> {
  const want = desiredService(config, service).settings;
  const container = await composeContainer(COMPOSE_ARGS, service);
  if (!container) return { line: `${service.padEnd(9)} not running (skipped)`, ok: true };
  const have = await runningSettings(container);
  const later = LIVE_ONLY.has(service) ? recreateDrift(want, have) : [];
  const off: string[] = [...liveDrift(want, have), ...(LIVE_ONLY.has(service) ? [] : recreateDrift(want, have))];
  if (service === "db-prod" && have.memory !== 0) off.push("db-prod has a hard memory limit");
  if (service === "db-prod" && !off.length) {
    const adjs = await processAdjs(container);
    if (!adjs.length || adjs.some((a) => a !== want.oomScoreAdj)) off.push(`processes' oom_score_adj [${[...new Set(adjs)].join(",")}] ≠ ${want.oomScoreAdj}`);
  }
  const note = later.length ? ` (${later.join(", ")} apply at its next recreate)` : "";
  if (!off.length) return { line: `${service.padEnd(9)} ok        ${describe(have)}${note}`, ok: true };
  return { line: `${service.padEnd(9)} MISMATCH  ${off.join(", ")}\n          running: ${describe(have)}\n          compose: ${describe(want)}`, ok: false };
}

async function check(): Promise<number> {
  const config = await composeConfig(COMPOSE_ARGS);
  let ok = true;
  for (const service of SERVICES) {
    const v = await checkService(config, service);
    console.log(v.line);
    ok &&= v.ok;
  }
  console.log(ok ? "memory guards match compose" : "memory guards DIFFER from compose (exit 1)");
  return ok ? 0 : 1;
}

/**
 * Inside a 256 MiB cgroup: process A holds 140 MiB with the target's oom_score_adj, then B (adj 0) grows without
 * bound. The kernel's OOM killer picks by oom_badness (memory + oom_score_adj), as it would in a global OOM.
 */
export const PROBE_SCRIPT =
  'echo "$ADJ" > /proc/self/oom_score_adj; (exec tail -c 140m /dev/zero) & A=$!; echo 0 > /proc/self/oom_score_adj; ' +
  "sleep 2; (exec tail /dev/zero) & B=$!; wait $B; if kill -0 $A 2>/dev/null; then kill $A; echo victim=B; else echo victim=A; fi";

export function parseVictim(out: string): "A" | "B" | null {
  const m = /victim=([AB])/.exec(out);
  return m ? (m[1] as "A" | "B") : null;
}

async function probe(container: string | undefined): Promise<number> {
  if (!container) {
    console.error("usage: pnpm mem probe <container>");
    return 2;
  }
  const adj = (await runningSettings(container)).oomScoreAdj;
  const r = await run("docker", [
    "run", "--rm", "--label", "hourglass.role=oom-probe", "--label", `hourglass.owner=${process.pid}`,
    "--memory", "256m", "--memory-swap", "256m", "--cap-add", "SYS_RESOURCE", "-e", `ADJ=${adj}`,
    "postgres:18-alpine", "sh", "-c", PROBE_SCRIPT,
  ]);
  const victim = parseVictim(r.out);
  console.log(`${container}: oom_score_adj ${adj} → victim=${victim ?? "?"} (${victim === "B" ? "protected: the neighbour is killed" : "UNPROTECTED: a process like this container's would be killed"})`);
  return victim === "B" ? 0 : 1;
}

export async function main(argv: readonly string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  if (cmd === "sample") {
    const i = rest.indexOf("--seconds");
    const seconds = i >= 0 ? Number(rest[i + 1]) : 600;
    if (!Number.isFinite(seconds) || seconds <= 0) return (console.error("--seconds must be a positive number"), 2);
    return sample(seconds);
  }
  if (cmd === "check") return check();
  if (cmd === "probe") return probe(rest[0]);
  console.error("usage: pnpm mem sample [--seconds N] | check | probe <container>");
  return 2;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(maskSecrets(err instanceof Error ? err.message : String(err)));
      process.exit(1);
    },
  );
}
