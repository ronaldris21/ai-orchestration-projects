import { describe, expect, it } from "vitest";
import { RETENTION_BOUND_MS } from "../../src/lib/tombstone-retention";
import { emailLabel, purgeLabel } from "./health-status";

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

describe("emailLabel", () => {
  const fine = { transport: "http", oldestDueSeconds: null, failedLastDay: 0, lastTickAt: ago(3_000) };

  it("is the transport alone when all is well", () => {
    expect(emailLabel(fine, NOW)).toBe("email=http");
    expect(emailLabel({ ...fine, transport: "off", failedLastDay: null }, NOW)).toBe("email=off");
  });

  it("counts the messages that failed in the last day", () => {
    expect(emailLabel({ ...fine, failedLastDay: 3 }, NOW)).toBe("email=http failed=3");
  });

  it("says how long the oldest message waits, once that is more than the worker's own pace", () => {
    expect(emailLabel({ ...fine, oldestDueSeconds: 120 }, NOW)).toBe("email=http");
    expect(emailLabel({ ...fine, oldestDueSeconds: 121 }, NOW)).toBe("email=http waiting=121s");
  });

  it("says when the worker has stopped, or has not finished a round yet", () => {
    expect(emailLabel({ ...fine, lastTickAt: ago(120_000) }, NOW)).toBe("email=http");
    expect(emailLabel({ ...fine, failedLastDay: 1, lastTickAt: ago(121_000) }, NOW)).toBe("email=http failed=1 STALE 121s");
    expect(emailLabel({ ...fine, lastTickAt: null }, NOW)).toBe("email=http STARTING");
  });

  it("is ? for an image that does not report it, or an answer it cannot read", () => {
    for (const email of [undefined, null, "off", {}, { transport: 1 }]) expect(emailLabel(email, NOW)).toBe("email=?");
    expect(emailLabel({ transport: "http", lastTickAt: "soon" }, NOW)).toBe("email=http STARTING");
  });
});
