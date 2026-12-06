// Memory guards for the compose services (CLK-68, docs/operations.md → "Memory guards").
// - dev/test databases: compose's memory limits are applied live with `docker update` (never a restart: the deploy and
//   cd locks, and every CI database, live on db-test).
// - db-prod: oom_score_adj and stop_grace_period can only change by recreating the container. `reconcileProdDb` does
//   that once, under the deploy lock and after the backup, and only when db-prod differs from compose.
import type { Lock } from "../lock";
import { tableCounts, withSql } from "./database";
import { type AppTarget, swapApp, waitHealthy } from "./docker";
import { must, run } from "./exec";
import { dataLossProblems } from "./history";

export type MemSettings = { memory: number; memorySwap: number; memoryReservation: number; oomScoreAdj: number; stopTimeoutS: number | null };
export type Running = MemSettings & { id: string; image: string; volume: string | null; project: string; usage: number };
export type DesiredService = { settings: MemSettings; image: string; volume: string | null; project: string };

const MiB = 1024 * 1024;
const UNITS: Record<string, number> = { b: 1, kib: 1024, mib: MiB, gib: 1024 * MiB, kb: 1e3, mb: 1e6, gb: 1e9 };

/** Bytes from `docker stats` ("180.9MiB / 7.75GiB" → the used part). */
export function parseMemUsage(text: string): number {
  const m = /^\s*([\d.]+)\s*([kKmMgG]?i?B)\b/.exec(text);
  const unit = m ? UNITS[m[2]!.toLowerCase()] : undefined;
  if (!m || unit === undefined) throw new Error(`unreadable docker stats memory "${text}"`);
  return Math.round(Number(m[1]) * unit);
}

/** Seconds from a Go duration as compose prints it ("1m0s", "60s", "1m30s", "500ms"). */
export function parseDuration(text: string): number {
  let total = 0;
  let rest = text;
  for (const m of text.matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)) {
    total += Number(m[1]) * { ms: 0.001, h: 3600, m: 60, s: 1 }[m[2] as "ms" | "h" | "m" | "s"];
    rest = rest.replace(m[0], "");
  }
  if (rest !== "" || text === "") throw new Error(`unreadable duration "${text}"`);
  return total;
}

function bytes(v: unknown, key: string): number {
  if (v === undefined || v === null) return 0;
  const s = String(v);
  if (!/^\d+$/.test(s)) throw new Error(`${key}: expected bytes, got "${s}"`);
  return Number(s);
}

type ComposeService = Record<string, unknown> & { volumes?: { type?: string; source?: string }[]; image?: string };
type ComposeJson = { name?: string; services?: Record<string, ComposeService>; volumes?: Record<string, { name?: string }> };

/**
 * One service from `docker compose <files> config --no-env-resolution --format json`. Compose normalizes the values
 * itself: bytes come as strings ("268435456"), stop_grace_period as "1m0s"; an absent key is 0 / null.
 */
export function desiredService(composeJson: unknown, service: string): DesiredService {
  const doc = composeJson as ComposeJson;
  const svc = doc.services?.[service];
  if (!svc) throw new Error(`compose has no service "${service}"`);
  const grace = svc.stop_grace_period;
  const settings: MemSettings = {
    memory: bytes(svc.mem_limit, "mem_limit"),
    memorySwap: bytes(svc.memswap_limit, "memswap_limit"),
    memoryReservation: bytes(svc.mem_reservation, "mem_reservation"),
    oomScoreAdj: Number(svc.oom_score_adj ?? 0),
    stopTimeoutS: grace === undefined || grace === null ? null : parseDuration(String(grace)),
  };
  const source = svc.volumes?.find((v) => v.type === "volume")?.source;
  const volume = source ? (doc.volumes?.[source]?.name ?? `${doc.name}_${source}`) : null;
  return { settings, image: svc.image ?? "", volume, project: doc.name ?? "" };
}

export const desiredSettings = (composeJson: unknown, service: string): MemSettings => desiredService(composeJson, service).settings;

/** Every service of the compose files, all profiles included. Env files are not read (`--no-env-resolution`). */
export async function composeConfig(composeArgs: string[]): Promise<unknown> {
  const r = await must("docker", ["compose", ...composeArgs, "--profile", "*", "config", "--no-env-resolution", "--format", "json"]);
  return JSON.parse(r.out) as unknown;
}

export async function composeService(composeArgs: string[], service: string): Promise<DesiredService> {
  return desiredService(await composeConfig(composeArgs), service);
}

export const composeSettings = async (composeArgs: string[], service: string): Promise<MemSettings> => (await composeService(composeArgs, service)).settings;

/**
 * The one container compose has for `service`, or "" when there is none. Throws when there are several (e.g. a
 * `Created` leftover of an interrupted recreate): which one compose would act on is then unknowable.
 */
export async function composeContainer(composeArgs: string[], service: string): Promise<string> {
  const r = await run("docker", ["compose", ...composeArgs, "--profile", "*", "ps", "--all", "--quiet", service]);
  const ids = r.code === 0 ? r.out.split("\n").map((l) => l.trim()).filter(Boolean) : [];
  if (ids.length > 1) throw new Error(`${service} has ${ids.length} containers (${ids.map((i) => i.slice(0, 12)).join(", ")}); a human removes the stray one first`);
  return ids[0] ?? "";
}

type Inspect = {
  Id: string;
  Image: string;
  HostConfig: { Memory: number; MemorySwap: number; MemoryReservation: number; OomScoreAdj: number };
  Config: { StopTimeout?: number | null; Labels?: Record<string, string> };
  Mounts?: { Type: string; Name?: string; Destination: string }[];
  State?: { Running?: boolean };
};

/** A container's memory settings, image id, data volume, compose project and current memory use (read only). */
export async function runningSettings(container: string): Promise<Running> {
  const [c] = JSON.parse((await must("docker", ["inspect", container])).out) as Inspect[];
  if (!c) throw new Error(`no container ${container}`);
  const stats = c.State?.Running ? await run("docker", ["stats", "--no-stream", "--format", "{{.MemUsage}}", c.Id]) : null;
  return {
    id: c.Id,
    memory: c.HostConfig.Memory,
    memorySwap: c.HostConfig.MemorySwap,
    memoryReservation: c.HostConfig.MemoryReservation,
    oomScoreAdj: c.HostConfig.OomScoreAdj,
    stopTimeoutS: c.Config.StopTimeout ?? null,
    image: c.Image,
    volume: c.Mounts?.find((m) => m.Type === "volume")?.Name ?? null,
    project: c.Config.Labels?.["com.docker.compose.project"] ?? "",
    usage: stats?.code === 0 ? parseMemUsage(stats.out) : 0,
  };
}

/** Fields `docker update` can change on a running container. */
export function liveDrift(want: MemSettings, have: MemSettings): (keyof MemSettings)[] {
  return (["memory", "memorySwap", "memoryReservation"] as const).filter((k) => want[k] !== have[k]);
}

/** Fields that only a recreate changes. A stop timeout compose doesn't set (null) is not drift. */
export function recreateDrift(want: MemSettings, have: MemSettings): (keyof MemSettings)[] {
  const out: (keyof MemSettings)[] = [];
  if (want.oomScoreAdj !== have.oomScoreAdj) out.push("oomScoreAdj");
  if (want.stopTimeoutS !== null && want.stopTimeoutS !== have.stopTimeoutS) out.push("stopTimeoutS");
  return out;
}

const mib = (n: number) => (n ? `${Math.round(n / MiB)} MiB` : "0");
export const describe = (s: MemSettings) =>
  `limit ${mib(s.memory)}, swap ${mib(s.memorySwap)}, reservation ${mib(s.memoryReservation)}, oom_score_adj ${s.oomScoreAdj}, stop ${s.stopTimeoutS === null ? "default" : `${s.stopTimeoutS} s`}`;

/** A live limit is refused when the container already uses more than this share of it. */
export const LIVE_HEADROOM = 0.8;

/**
 * db-dev / db-test only: `docker update --memory --memory-swap --memory-reservation` to compose's values. Never
 * recreates or restarts. Skips (and says why) when the container uses more than 80 % of the new limit.
 */
export async function applyLiveMemory(composeArgs: string[], service: "db-dev" | "db-test", log: (m: string) => void): Promise<string> {
  const container = await composeContainer(composeArgs, service);
  if (!container) return `${service}: no container, nothing to update`;
  const want = await composeSettings(composeArgs, service);
  const have = await runningSettings(container);
  const drift = liveDrift(want, have);
  if (!drift.length) return `${service}: memory matches compose (${describe(have)})`;
  if (!want.memory) return `${service}: compose sets no mem_limit; left as is`;
  if (have.usage > LIVE_HEADROOM * want.memory) {
    const why = `${service}: NOT updated, it uses ${mib(have.usage)}, above ${LIVE_HEADROOM * 100} % of the new limit ${mib(want.memory)}`;
    log(`!! ${why}`);
    return why;
  }
  const swap = want.memorySwap || want.memory;
  await must("docker", ["update", "--memory", String(want.memory), "--memory-swap", String(swap), "--memory-reservation", String(want.memoryReservation), container]);
  return `${service}: memory updated live (${drift.join(", ")}): ${describe({ ...want, memorySwap: swap })}`;
}

/** What the deploy's `db` step reconciles. Only db-prod: the type can't name db-test, whose restart would drop the locks. */
export type DbReconcile = { composeArgs: string[]; service: "db-prod"; dbUrl: string; expect: { project: string; volume: string } };
/** Set by `reconcileProdDb` right before its `docker compose up`: the deploy's catch may only recover db-prod after that. */
export type DbStepState = { recreateStarted: boolean };
export type ReconcileCtx = { lock: Pick<Lock, "assertHeld">; app: AppTarget | null; appSha: string; log: (m: string) => void; prefix?: string; state: DbStepState };

async function imageId(ref: string): Promise<string> {
  const r = await run("docker", ["image", "inspect", "--format", "{{.Id}}", ref]);
  return r.code === 0 ? r.out.trim() : "";
}

/** Everything that must hold before db-prod is stopped. Returns the problems; empty means go. */
async function recreatePreconditions(r: DbReconcile, want: DesiredService, have: Running): Promise<string[]> {
  const problems: string[] = [];
  if (have.project !== r.expect.project || want.project !== r.expect.project)
    problems.push(`compose project: running ${have.project || "?"}, compose ${want.project || "?"}, expected ${r.expect.project}`);
  if (have.volume !== r.expect.volume || want.volume !== r.expect.volume)
    problems.push(`data volume: running ${have.volume ?? "none"}, compose ${want.volume ?? "none"}, expected ${r.expect.volume}`);
  const id = await imageId(want.image);
  if (!id || id !== have.image)
    problems.push(`image: running ${have.image}, compose's ${want.image} is ${id || "not present locally"}; recreating would change the Postgres build`);
  return problems;
}

/** `docker compose up` for the one database service: no deps, no build, no pull. */
export const upDbArgs = (r: Pick<DbReconcile, "composeArgs" | "service">) => [
  "compose", ...r.composeArgs, "up", "--detach", "--no-deps", "--no-build", "--pull", "never", "--wait", "--wait-timeout", "120", "--timeout", "60", r.service,
];

/** Auth bookkeeping rows expire and are deleted by the running app, so they may shrink during the restart. */
const SHRINKABLE = ["public.session", "public.verification"];

/** After the recreate: settings as compose says, same volume, no table lost rows, the app still serves. */
async function verifyRecreate(r: DbReconcile, want: DesiredService, before: Record<string, number>, ctx: ReconcileCtx): Promise<string> {
  const container = await composeContainer(r.composeArgs, r.service);
  const now = await runningSettings(container);
  const off = [...liveDrift(want.settings, now), ...recreateDrift(want.settings, now)];
  if (off.length) throw new Error(`${r.service} recreated but differs from compose on ${off.join(", ")}: ${describe(now)}`);
  if (now.volume !== r.expect.volume) throw new Error(`${r.service} came back on volume ${now.volume}, not ${r.expect.volume}`);
  const after = await tableCounts(r.dbUrl);
  const problems = dataLossProblems(before, after);
  const lost = problems.filter((p) => !SHRINKABLE.some((t) => p.startsWith(`table ${t} lost rows`)));
  if (problems.length > lost.length) ctx.log(`expired auth rows deleted during the restart (allowed): ${problems.filter((p) => !lost.includes(p)).join("; ")}`);
  if (lost.length) throw new Error(`${r.service} lost data across the recreate: ${lost.join("; ")}`);
  const changed = Object.keys(after).filter((t) => after[t] !== before[t]);
  ctx.log(`row counts: ${Object.keys(before).length} tables, ${changed.length ? `grew in ${changed.join(", ")} (writes during the restart)` : "identical before and after"}`);
  if (ctx.app && ctx.appSha) await appStillServes(ctx.app, ctx.appSha, ctx);
  return container;
}

async function appStillServes(app: AppTarget, sha: string, ctx: ReconcileCtx): Promise<void> {
  try {
    await waitHealthy(app.url, sha, 60_000);
  } catch (err) {
    ctx.log(`${app.name} unhealthy after the database restart (${err instanceof Error ? err.message : err}); recreating it once on the same image`);
    await swapApp(app, sha, ctx.prefix ?? "");
    await waitHealthy(app.url, sha, 60_000);
  }
}

/**
 * Production only (the deploy's `db` step, deploy lock held, after the backup). When db-prod matches compose it
 * returns at once (every deploy after the first). Otherwise it checks project, volume and image, checkpoints, counts
 * rows, recreates db-prod alone, and proves settings, volume, row counts and app health afterwards.
 */
export async function reconcileProdDb(r: DbReconcile, ctx: ReconcileCtx): Promise<string> {
  const want = await composeService(r.composeArgs, r.service);
  const container = await composeContainer(r.composeArgs, r.service);
  if (!container) throw new Error(`${r.service} has no container; refusing to create a production database from a deploy`);
  const have = await runningSettings(container);
  const drift = [...liveDrift(want.settings, have), ...recreateDrift(want.settings, have)];
  if (!drift.length) return `${r.service} matches compose (no restart): ${describe(have)}`;
  const problems = await recreatePreconditions(r, want, have);
  if (problems.length) throw new Error(`refusing to recreate ${r.service}: ${problems.join("; ")}`);
  await withSql(r.dbUrl, (sql) => sql`checkpoint`);
  const before = await tableCounts(r.dbUrl);
  ctx.log(`recreating ${r.service} (${drift.join(", ")} differ): ${describe(have)} → ${describe(want.settings)}`);
  await ctx.lock.assertHeld();
  ctx.state.recreateStarted = true;
  // Not interruptible (signal: null), like a migration in flight: a stop or a lost lock here would kill compose
  // mid-recreate and could leave db-prod stopped beside a stray `Created` container. --wait-timeout and --timeout bound it.
  await must("docker", upDbArgs(r), { echo: ctx.prefix, signal: null });
  const now = await verifyRecreate(r, want, before, ctx);
  return `${r.service} recreated (${now.slice(0, 12)}): ${describe(want.settings)}; volume ${r.expect.volume}; no rows lost${ctx.app && ctx.appSha ? `; ${ctx.app.name} healthy` : ""}`;
}

async function recoveryProblems(r: DbReconcile): Promise<string[]> {
  try {
    const want = await composeService(r.composeArgs, r.service);
    const container = await composeContainer(r.composeArgs, r.service);
    return container ? await recreatePreconditions(r, want, await runningSettings(container)) : [];
  } catch (err) {
    return [err instanceof Error ? err.message : String(err)];
  }
}

export type DbRecovery = "untouched" | "skipped" | "refused" | "recovered" | "failed";

/**
 * The deploy's catch for a failed `db` step. db-prod is left alone unless the step had started its `docker compose
 * up`; then, only while this run still holds the deploy lock and project, volume and image still check out, it runs
 * the same `up` once more (a no-op when db-prod already runs as compose says).
 */
export async function recoverProdDb(r: DbReconcile, state: DbStepState, lock: Pick<Lock, "assertHeld">, log: (m: string) => void): Promise<DbRecovery> {
  const human = `A human checks ${r.service} and, only if it is down, runs: docker ${upDbArgs(r).join(" ")}`;
  if (!state.recreateStarted) {
    log(`${r.service} untouched: the db step stopped before restarting it`);
    return "untouched";
  }
  try {
    await lock.assertHeld();
  } catch {
    log(`!! deploy lock lost: ${r.service} not brought up again by this run. ${human}`);
    return "skipped";
  }
  const problems = await recoveryProblems(r);
  if (problems.length) {
    log(`!! not bringing ${r.service} up again: ${problems.join("; ")}. ${human}`);
    return "refused";
  }
  const up = await run("docker", upDbArgs(r), { signal: null });
  const now = await composeContainer(r.composeArgs, r.service).catch(() => "");
  log(`${r.service} after recovery (compose up exit ${up.code}): ${now ? describe(await runningSettings(now)) : "no container"}`);
  if (up.code === 0) return "recovered";
  log(`!! ${r.service} may be down. ${human}`);
  return "failed";
}

export type DbDriftTarget = { composeArgs: string[]; service: "db-prod"; expect: { project: string; volume: string } };
export type DbDrift = { container: string; fields: (keyof MemSettings)[]; text: string };

export async function dbDrift(t: DbDriftTarget): Promise<DbDrift> {
  throw new Error(`not implemented (${t.service})`);
}
