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
