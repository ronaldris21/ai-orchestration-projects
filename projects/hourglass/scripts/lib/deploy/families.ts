// `pnpm pipeline status` prints app-prod's health once per loopback family it publishes (CLK-181). The versions must agree:
// a squatter on one family, or a half-finished swap, shows up as a difference.
const VERSION = /version=(\S+)/;

/** A warning when the health lines of the families don't all report the same version, else null. */
export function familyMismatch(lines: readonly string[]): string | null {
  const versions = lines.map((l) => VERSION.exec(l)?.[1] ?? "none");
  return new Set(versions).size > 1 ? `the loopback families disagree (${versions.join(" vs ")}): see docs/operations.md, CLK-181` : null;
}
