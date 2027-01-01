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
