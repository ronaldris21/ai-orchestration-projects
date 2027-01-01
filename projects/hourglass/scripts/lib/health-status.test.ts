import { describe, expect, it } from "vitest";
import { RETENTION_BOUND_MS } from "../../src/lib/tombstone-retention";
import { emailLabel, lastEmailCounts, overdueLabel, purgeLabel } from "./health-status";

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

describe("emailLabel", () => {
  const counts = { transport: "http", failedLastDay: 0, waitingSeconds: 0 };

  it("is what the health answer says, and the counts of the newest log line", () => {
    expect(emailLabel("ok", counts)).toBe("email=ok http");
    expect(emailLabel("late", { ...counts, failedLastDay: 3, waitingSeconds: 400 })).toBe("email=late http failed=3 waiting=400s");
  });

  it("is the health answer alone without a log line, and ? for an image that does not report it", () => {
    expect(emailLabel("ok", null)).toBe("email=ok");
    for (const health of [undefined, null, {}, "fine"]) expect(emailLabel(health, null)).toBe("email=?");
  });
});

describe("lastEmailCounts", () => {
  const line = (failedLastDay: number, over: object = {}) => JSON.stringify({ evt: "email_status", transport: "mailbox", failedLastDay, waitingSeconds: 0, ...over });

  it("reads the newest email_status line of a container's log", () => {
    const log = [line(1), "plain text", '{"evt":"email_sent"}', line(2), '{"evt":"console","msg":"email_status"}', "{broken email_status", ""].join("\n");
    expect(lastEmailCounts(log)).toEqual({ transport: "mailbox", failedLastDay: 2, waitingSeconds: 0 });
  });

  it("is null when there is none, or its fields are not what the app writes", () => {
    for (const log of ["", "text", line(1, { transport: 5 }), line(1, { failedLastDay: "x" })]) expect(lastEmailCounts(log)).toBeNull();
  });
});
