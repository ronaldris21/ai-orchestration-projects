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

/** The fragment for billing (CLK-457). Empty for an image that predates the field. */
export function billingLabel(billing: unknown): string {
  const ok = typeof billing === "object" && billing !== null && "ok" in billing ? billing.ok : undefined;
  if (typeof ok !== "boolean") return "";
  return ok ? "billing=ok" : "billing=attention";
}

/** For a health line that says `billing=attention`: where the reason is. Health is public, so only the container's log has it. */
export function billingLogHint(healthLine: string, container: string | undefined): string | null {
  if (!container || !healthLine.includes("billing=attention")) return null;
  return `why: docker logs ${container} 2>&1 | grep '"evt":"billing_attention"' | tail -1   (no line: look for billing_failed)`;
}

/** One line about the app on a port of this machine, from its /api/health. Any failure to answer is "down". */
export async function appHealth(port: number, host = "127.0.0.1"): Promise<string> {
  try {
    const res = await fetch(`http://${host}:${port}/api/health`, { signal: AbortSignal.timeout(1500) });
    const body = (await res.json()) as { status?: string; version?: string; db?: string; tombstonePurge?: { lastDrainedAt?: string | null }; billing?: unknown };
    return `${res.status} ${body.status ?? "?"} db=${body.db ?? "?"} version=${body.version ?? "?"} ${purgeLabel(body.tombstonePurge?.lastDrainedAt, new Date())} ${billingLabel(body.billing)}`.trimEnd();
  } catch {
    return "down";
  }
}
