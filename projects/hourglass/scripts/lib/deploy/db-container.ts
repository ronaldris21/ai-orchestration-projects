// Memory guards for the compose services (CLK-68, docs/operations.md → "Memory guards").
// - dev/test databases: compose's memory limits are applied live with `docker update` (never a restart: the deploy and
//   cd locks, and every CI database, live on db-test).
// - db-prod: oom_score_adj and stop_grace_period only change by recreating the container. Here db-prod is only
//   reported (`dbDrift`, read only); the attended db-reconcile (CLK-98) is the one thing that recreates it.
import { must, run } from "./exec";

export type MemSettings = { memory: number; memorySwap: number; memoryReservation: number; oomScoreAdj: number; stopTimeoutS: number | null };
export type Health = "healthy" | "starting" | "unhealthy" | "none";
export type Running = MemSettings & { id: string; image: string; volume: string | null; project: string; usage: number; running: boolean; health: Health };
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

async function containerIds(...filters: string[]): Promise<string[]> {
  const r = await must("docker", ["ps", "--all", "--no-trunc", "--quiet", ...filters.flatMap((f) => ["--filter", f])]);
  return r.out.split("\n").map((l) => l.trim()).filter(Boolean);
}

/**
 * The one container compose has for `service`, or "" when there is none. One-off `run` containers don't count. Throws
 * when there are several (e.g. a `Created` leftover of an interrupted recreate): which one compose would act on is
 * then unknowable.
 */
export async function composeContainer(composeArgs: string[], service: string, project?: string): Promise<string> {
  const name = project ?? desiredService(await composeConfig(composeArgs), service).project;
  const ids = await containerIds(`label=com.docker.compose.project=${name}`, `label=com.docker.compose.service=${service}`, "label=com.docker.compose.oneoff=False");
  if (ids.length > 1) throw new Error(`${service} has ${ids.length} containers (${ids.map((i) => i.slice(0, 12)).join(", ")}); a human removes the stray one first`);
  return ids[0] ?? "";
}

type Inspect = {
  Id: string;
  Image: string;
  HostConfig: { Memory: number; MemorySwap: number; MemoryReservation: number; OomScoreAdj: number };
  Config: { StopTimeout?: number | null; Labels?: Record<string, string> };
  Mounts?: { Type: string; Name?: string; Destination: string }[];
  State?: { Running?: boolean; Health?: { Status?: string } };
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
    running: c.State?.Running === true,
    health: (c.State?.Health?.Status as Health | undefined) ?? "none",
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

export type DbDriftTarget = { composeArgs: string[]; service: "db-prod"; expect: { project: string; volume: string } };
export type DbDrift = { container: string; fields: (keyof MemSettings)[]; text: string };

/**
 * Read only (compose config, docker ps, inspect, stats). How db-prod's memory settings differ from compose's. Throws
 * unless there is exactly one service container, running and healthy, in `expect.project`, on `expect.volume`, with
 * no other container (of any project) mounting that volume: a deploy about to migrate must not go on against that.
 */
export async function dbDrift(t: DbDriftTarget): Promise<DbDrift> {
  const want = await composeService(t.composeArgs, t.service);
  const container = await composeContainer(t.composeArgs, t.service, want.project);
  if (!container) throw new Error(`${t.service} has no container`);
  const have = await runningSettings(container);
  const { project, volume } = t.expect;
  if (have.project !== project || want.project !== project) throw new Error(`${t.service} compose project: running ${have.project || "?"}, compose ${want.project || "?"}, expected ${project}`);
  if (have.volume !== volume || want.volume !== volume) throw new Error(`${t.service} data volume: running ${have.volume ?? "none"}, compose ${want.volume ?? "none"}, expected ${volume}`);
  if (!have.running) throw new Error(`${t.service} is not running`);
  if (have.health !== "healthy") throw new Error(`${t.service} health "${have.health}", expected "healthy"`);
  const others = (await containerIds(`volume=${volume}`)).filter((id) => id !== container);
  if (others.length) throw new Error(`${volume} is also mounted by ${others.map((i) => i.slice(0, 12)).join(", ")}`);
  const fields = [...liveDrift(want.settings, have), ...recreateDrift(want.settings, have)];
  return { container, fields, text: fields.map((f) => `${f} want ${want.settings[f]} have ${have[f]}`).join(", ") };
}
