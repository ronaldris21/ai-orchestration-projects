// The CSP soak evidence (CLK-168, docs/operations.md "Script CSP"): `pnpm csp:report` summarizes one container's
// `csp_violation` log lines into a snapshot, and `coverage` adds snapshots up. Pure, so it is unit tested.
import { CSP_PROBE_PREFIX } from "../../src/lib/csp";

export type SoakGroup = { directive: string; disposition: string; blocked: string; host: string | null; path: string; source: string; lines: number; dropped: number };
export type SoakSnapshot = {
  env: "testing" | "production";
  container: string;
  image: string;
  startedAt: string;
  /** Timestamp of the first log line still retained (json-file rotation drops the oldest). Coverage starts here. */
  from: string;
  /** Timestamp of the last line read. */
  until: string;
  firstParty: SoakGroup[];
  noise: SoakGroup[];
  /** The largest cumulative droppedGlobal on any line: reports the overall cap refused, which nobody saw. */
  droppedGlobal: number;
  probe: "ok" | "missing" | "not-run";
};

const HOUR_MS = 3_600_000;

type Parsed = { at: string; body: Record<string, unknown> | null };

function parseLine(raw: string): Parsed | null {
  const space = raw.indexOf(" ");
  if (space <= 0) return null;
  const at = raw.slice(0, space);
  if (Number.isNaN(Date.parse(at))) return null;
  try {
    const body: unknown = JSON.parse(raw.slice(space + 1));
    return { at, body: body !== null && typeof body === "object" ? (body as Record<string, unknown>) : null };
  } catch {
    return { at, body: null };
  }
}

const str = (v: unknown, fallback = "?") => (typeof v === "string" ? v : fallback);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

function groupKey(g: Omit<SoakGroup, "lines" | "dropped">): string {
  return [g.directive, g.disposition, g.blocked, g.host ?? "", g.path, g.source].join("|");
}

function addTo(groups: Map<string, SoakGroup>, body: Record<string, unknown>) {
  const g = {
    directive: str(body.directive),
    disposition: str(body.disposition),
    blocked: str(body.blocked),
    host: typeof body.host === "string" ? body.host : null,
    path: str(body.path),
    source: str(body.source),
  };
  const key = groupKey(g);
  const existing = groups.get(key) ?? { ...g, lines: 0, dropped: 0 };
  existing.lines += 1;
  existing.dropped += num(body.dropped);
  groups.set(key, existing);
}

/**
 * `lines` come from `docker logs --timestamps` ("<RFC3339> <json>"). Non-JSON lines and other evts count for `from`
 * and `until` only. Noise is a violation whose blocked or source class is "extension". The probe is the line whose
 * path is exactly `probePath`; any other `/__csp_probe-…` line is ignored, so an older or forged probe can't satisfy it.
 */
export function summarize(lines: readonly string[], meta: Pick<SoakSnapshot, "env" | "container" | "image" | "startedAt">, probePath: string | null): SoakSnapshot {
  const parsed = lines.map(parseLine).filter((p): p is Parsed => p !== null);
  const firstParty = new Map<string, SoakGroup>();
  const noise = new Map<string, SoakGroup>();
  let droppedGlobal = 0;
  let probeSeen = false;
  for (const { body } of parsed) {
    if (!body || body.evt !== "csp_violation") continue;
    droppedGlobal = Math.max(droppedGlobal, num(body.droppedGlobal));
    const path = str(body.path);
    if (path.startsWith(CSP_PROBE_PREFIX)) {
      probeSeen ||= probePath !== null && path === probePath;
      continue;
    }
    addTo(body.blocked === "extension" || body.source === "extension" ? noise : firstParty, body);
  }
  const sorted = (m: Map<string, SoakGroup>) => [...m.values()].sort((a, b) => b.lines - a.lines);
  return {
    ...meta,
    from: parsed[0]?.at ?? meta.startedAt,
    until: parsed.at(-1)?.at ?? meta.startedAt,
    firstParty: sorted(firstParty),
    noise: sorted(noise),
    droppedGlobal,
    probe: probePath === null ? "not-run" : probeSeen ? "ok" : "missing",
  };
}

/**
 * Hours covered (each container once, the latest snapshot of it, `until` − `from`), first-party lines, global drops
 * and unprobed snapshots. clean = no first-party line, no global drop and every snapshot probed.
 */
export function coverage(snaps: readonly SoakSnapshot[]): { hours: number; firstParty: number; droppedGlobal: number; unprobed: number; clean: boolean } {
  const latest = new Map<string, SoakSnapshot>();
  for (const s of snaps) {
    const have = latest.get(s.container);
    if (!have || Date.parse(s.until) >= Date.parse(have.until)) latest.set(s.container, s);
  }
  const kept = [...latest.values()];
  const hours = kept.reduce((sum, s) => sum + Math.max(0, Date.parse(s.until) - Date.parse(s.from)) / HOUR_MS, 0);
  const firstParty = kept.reduce((sum, s) => sum + s.firstParty.reduce((n, g) => n + g.lines, 0), 0);
  const droppedGlobal = kept.reduce((sum, s) => sum + s.droppedGlobal, 0);
  const unprobed = kept.filter((s) => s.probe !== "ok").length;
  return { hours, firstParty, droppedGlobal, unprobed, clean: firstParty === 0 && droppedGlobal === 0 && unprobed === 0 };
}
