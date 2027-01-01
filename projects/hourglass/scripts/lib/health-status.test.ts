import { afterEach, describe, expect, it, vi } from "vitest";
import { RETENTION_BOUND_MS } from "../../src/lib/tombstone-retention";
import { appHealth, billingLabel, billingLogHint, purgeLabel } from "./health-status";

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

describe("billingLabel", () => {
  it.each([
    ["ok", { ok: true }, "billing=ok"],
    ["attention", { ok: false }, "billing=attention"],
    ["nothing for an app that predates the field", undefined, ""],
    ["nothing for an answer it doesn't know", { ok: "yes" }, ""],
    ["nothing for null", null, ""],
  ])("shows %s", (_, billing, label) => {
    expect(billingLabel(billing)).toBe(label);
  });
});

describe("billingLogHint", () => {
  it("is the command that shows the last line, for attention only", () => {
    expect(billingLogHint("200 ok db=ok version=abc purge=1s ago billing=attention", "clockify-app-prod-1")).toContain(`docker logs clockify-app-prod-1 2>&1 | grep '"evt":"billing_attention"' | tail -1`);
    for (const line of ["200 ok billing=ok", "200 ok purge=?", "down"]) expect(billingLogHint(line, "clockify-app-prod-1")).toBeNull();
  });

  it("has no command without a container", () => {
    expect(billingLogHint("200 ok billing=attention", undefined)).toBeNull();
  });
});

describe("appHealth", () => {
  afterEach(() => void vi.unstubAllGlobals());
  const answering = (more: object) => vi.stubGlobal("fetch", async () => Response.json({ status: "ok", db: "ok", version: "abc", tombstonePurge: { lastDrainedAt: null }, ...more }));

  it("adds billing at the end, and nothing for an app that predates it", async () => {
    answering({ billing: { ok: false } });
    expect(await appHealth(1)).toBe("200 ok db=ok version=abc purge=never billing=attention");
    answering({});
    expect(await appHealth(1)).toBe("200 ok db=ok version=abc purge=never");
  });
});
