// pnpm tsx scripts/sample-connections.ts [--hz 10] [--out file.tsv] -- <command...> (CLK-127, docs/operations.md → "Connection budget").
// Runs the command and polls db-test's pg_stat_activity (client backends, not this sampler) while it runs. Read-only.
// Prints the baseline (median of 5 quiet samples before the start), the peak of the total, and the peak of the run's own
// connections: those on a throwaway database whose owner pid (COMMENT ON DATABASE) is the command or a descendant.
import { spawn, spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import postgres from "postgres";
import { readEnvFile } from "./lib/env";

type Row = { datname: string | null; owner_pid: string | null; n: number };
export type Sample = { t: number; total: number; own: number; foreign: number };

export function descendants(root: number, psOutput: string): Set<number> {
  const children = new Map<number, number[]>();
  for (const line of psOutput.split("\n")) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number);
    if (pid === undefined || ppid === undefined || Number.isNaN(pid) || Number.isNaN(ppid)) continue;
    children.set(ppid, [...(children.get(ppid) ?? []), pid]);
  }
  const out = new Set([root]);
  for (const pid of out) for (const c of children.get(pid) ?? []) out.add(c);
  return out;
}

export function summarize(rows: readonly Row[], mine: ReadonlySet<number>): Omit<Sample, "t"> {
  let total = 0;
  let own = 0;
  let foreign = 0;
  for (const r of rows) {
    total += r.n;
    if (r.owner_pid === null) continue;
    if (mine.has(Number(r.owner_pid))) own += r.n;
    else foreign += r.n;
  }
  return { total, own, foreign };
}

export function flagValue(flags: readonly string[], name: string): string | undefined {
  const i = flags.indexOf(name);
  return i === -1 ? undefined : flags[i + 1];
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;

async function main() {
  const argv = process.argv.slice(2);
  const sep = argv.indexOf("--");
  if (sep === -1 || sep === argv.length - 1) throw new Error("usage: sample-connections [--hz N] [--out file] -- <command...>");
  const flags = argv.slice(0, sep);
  const flag = (name: string) => flagValue(flags, name);
  const hz = Number(flag("--hz") ?? 10);
  const out = flag("--out");
  const [cmd, ...args] = argv.slice(sep + 1) as [string, ...string[]];

  const url = readEnvFile("testing").DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL missing from .env.testing");
  const sql = postgres(url, { max: 1, onnotice: () => {}, connection: { application_name: "hourglass-sampler" } });
  const poll = (): Promise<Row[]> => sql<Row[]>`
    select a.datname,
           case when a.datname ~ '^(ci|preview)_' then (shobj_description(d.oid, 'pg_database')::json ->> 'pid') end as owner_pid,
           count(*)::int as n
    from pg_stat_activity a left join pg_database d on d.oid = a.datid
    where a.backend_type = 'client backend' and a.pid <> pg_backend_pid()
    group by 1, 2`;

  const quiet: number[] = [];
  for (let i = 0; i < 5; i++) {
    quiet.push(summarize(await poll(), new Set()).total);
    await new Promise((r) => setTimeout(r, 200));
  }
  const baseline = median(quiet);

  const started = Date.now();
  const child = spawn(cmd, args, { stdio: "inherit" });
  let exited: number | null = null;
  child.once("exit", (code) => (exited = code ?? 1));
  let mine = new Set([child.pid ?? 0]);
  let lastPs = 0;
  const samples: Sample[] = [];
  while (exited === null) {
    const now = Date.now();
    if (now - lastPs > 1000) {
      mine = descendants(child.pid ?? 0, spawnSync("ps", ["-A", "-o", "pid=,ppid="]).stdout.toString());
      lastPs = now;
    }
    samples.push({ t: now - started, ...summarize(await poll(), mine) });
    await new Promise((r) => setTimeout(r, 1000 / hz));
  }
  const wallS = (Date.now() - started) / 1000;
  await sql.end();

  const peak = (k: keyof Omit<Sample, "t">) => Math.max(0, ...samples.map((s) => s[k]));
  if (out) writeFileSync(out, ["t_ms\ttotal\town\tforeign", ...samples.map((s) => `${s.t}\t${s.total}\t${s.own}\t${s.foreign}`)].join("\n") + "\n");
  console.log(
    `sample-connections: ${JSON.stringify({ command: [cmd, ...args].join(" "), exit: exited, wallS: Number(wallS.toFixed(1)), samples: samples.length, hz, baseline, peakTotal: peak("total"), peakTotalMinusBaseline: peak("total") - baseline, peakOwn: peak("own"), peakForeign: peak("foreign") })}`,
  );
  process.exit(exited ?? 1);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
