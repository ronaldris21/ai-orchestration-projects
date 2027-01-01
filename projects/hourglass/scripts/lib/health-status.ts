import { RETENTION_BOUND_MS } from "../../src/lib/tombstone-retention";

/** The `pnpm pipeline status` fragment for an app's last drained tombstone purge. `undefined` is an image that predates the field. */
export function purgeLabel(lastDrainedAt: string | null | undefined, now: Date): string {
  if (lastDrainedAt === undefined) return "purge=?";
  if (lastDrainedAt === null) return "purge=never";
  const at = Date.parse(lastDrainedAt);
  if (Number.isNaN(at)) return "purge=?";
  const ageMs = Math.max(0, now.getTime() - at);
  const seconds = Math.floor(ageMs / 1000);
  return ageMs > RETENTION_BOUND_MS ? `purge=STALE ${seconds}s` : `purge=${seconds}s ago`;
}

/** The same for deleted workspaces that should be gone (CLK-445). Nothing when there are none or the image does not say. */
export const overdueLabel = (overdue: number | null | undefined): string => (overdue ? ` workspace-purge=OVERDUE ${overdue}` : "");

/** One line about the app on a port of this machine, from its /api/health. Any failure to answer is "down". */
export async function appHealth(port: number, host = "127.0.0.1"): Promise<string> {
  try {
    const res = await fetch(`http://${host}:${port}/api/health`, { signal: AbortSignal.timeout(1500) });
    const body = (await res.json()) as { status?: string; version?: string; db?: string; tombstonePurge?: { lastDrainedAt?: string | null }; workspacePurge?: { overdue?: number | null } };
    return `${res.status} ${body.status ?? "?"} db=${body.db ?? "?"} version=${body.version ?? "?"} ${purgeLabel(body.tombstonePurge?.lastDrainedAt, new Date())}${overdueLabel(body.workspacePurge?.overdue)}`;
  } catch {
    return "down";
  }
}
