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

export type EmailCounts = { transport: string; failedLastDay: number; waitingSeconds: number };

/** The newest `email_status` line in a container's log. The app writes one at least every hour. Null when there is none. */
export function lastEmailCounts(log: string): EmailCounts | null {
  for (const line of log.split("\n").reverse()) {
    if (!line.includes('"evt":"email_status"')) continue;
    try {
      const { transport, failedLastDay, waitingSeconds } = JSON.parse(line) as Record<string, unknown>;
      if (typeof transport === "string" && typeof failedLastDay === "number" && typeof waitingSeconds === "number") return { transport, failedLastDay, waitingSeconds };
    } catch {
      // not a whole line: look at the one before
    }
  }
  return null;
}

/**
 * The `pnpm pipeline status` fragment for email. `/api/health` is public and says only `ok` or `late`; the counts come
 * from the container's log. `?` is an image that predates the field.
 */
export function emailLabel(health: unknown, counts: EmailCounts | null): string {
  if (health !== "ok" && health !== "late") return "email=?";
  const parts = [`email=${health}`];
  if (counts) parts.push(counts.transport);
  if (counts && counts.failedLastDay > 0) parts.push(`failed=${counts.failedLastDay}`);
  if (counts && counts.waitingSeconds > 0) parts.push(`waiting=${counts.waitingSeconds}s`);
  return parts.join(" ");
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

/** One line about the app on a port of this machine, from its /api/health and, for email, its log. Any failure to answer is "down". */
export async function appHealth(port: number, host = "127.0.0.1", emailCounts: EmailCounts | null = null): Promise<string> {
  try {
    const res = await fetch(`http://${host}:${port}/api/health`, { signal: AbortSignal.timeout(1500) });
    const body = (await res.json()) as { status?: string; version?: string; db?: string; tombstonePurge?: { lastDrainedAt?: string | null }; workspacePurge?: { overdue?: number | null }; email?: unknown; billing?: unknown };
    return `${res.status} ${body.status ?? "?"} db=${body.db ?? "?"} version=${body.version ?? "?"} ${purgeLabel(body.tombstonePurge?.lastDrainedAt, new Date())}${overdueLabel(body.workspacePurge?.overdue)} ${emailLabel(body.email, emailCounts)} ${billingLabel(body.billing)}`.trimEnd();
  } catch {
    return "down";
  }
}
