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

/** The worker runs every 2 s and counts once a minute: past this something is wrong. */
const EMAIL_BEHIND_SECONDS = 120;

/** The `pnpm pipeline status` fragment for an app's `email` health field, as the app answered it. Unreadable, or from an image that predates it: `?`. */
export function emailLabel(email: unknown, now: Date): string {
  const { transport, failedLastDay, oldestDueSeconds, lastTickAt } = (email ?? {}) as Record<string, unknown>;
  if (typeof transport !== "string") return "email=?";
  const [failed, waiting] = [Number(failedLastDay ?? 0), Number(oldestDueSeconds ?? 0)];
  const age = Math.floor((now.getTime() - Date.parse(String(lastTickAt))) / 1000);
  const parts = [`email=${transport}`];
  if (failed > 0) parts.push(`failed=${failed}`);
  if (waiting > EMAIL_BEHIND_SECONDS) parts.push(`waiting=${waiting}s`);
  if (Number.isNaN(age)) parts.push("STARTING");
  else if (age > EMAIL_BEHIND_SECONDS) parts.push(`STALE ${age}s`);
  return parts.join(" ");
}
