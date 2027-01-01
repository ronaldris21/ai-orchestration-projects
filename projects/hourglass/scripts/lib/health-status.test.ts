import { describe, expect, it } from "vitest";
import { RETENTION_BOUND_MS } from "../../src/lib/tombstone-retention";
import { overdueLabel, purgeLabel } from "./health-status";

const NOW = new Date("2026-12-09T12:00:00.000Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

describe("purgeLabel", () => {
  it("shows how long ago the last drained purge was", () => {
    expect(purgeLabel(ago(12_000), NOW)).toBe("purge=12s ago");
    expect(purgeLabel(ago(0), NOW)).toBe("purge=0s ago");
  });

  it("is still fine at the bound and STALE one second past it", () => {
    expect(purgeLabel(ago(RETENTION_BOUND_MS), NOW)).toBe("purge=300s ago");
    expect(purgeLabel(ago(RETENTION_BOUND_MS + 1_000), NOW)).toBe("purge=STALE 301s");
  });

  it("says never when no purge has drained yet, and ? for an image that does not report it", () => {
    expect(purgeLabel(null, NOW)).toBe("purge=never");
    expect(purgeLabel(undefined, NOW)).toBe("purge=?");
  });

  it("treats a timestamp it cannot read as unknown", () => {
    expect(purgeLabel("not a date", NOW)).toBe("purge=?");
  });
});

describe("overdueLabel", () => {
  it("shows only deleted workspaces that should be gone", () => {
    expect([undefined, null, 0].map(overdueLabel)).toEqual(["", "", ""]);
    expect(overdueLabel(2)).toBe(" workspace-purge=OVERDUE 2");
  });
});
