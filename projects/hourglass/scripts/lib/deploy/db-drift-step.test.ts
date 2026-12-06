import { beforeEach, describe, expect, it, vi } from "vitest";
import { notify } from "../notify";
import { dbDrift } from "./db-container";
import { dbDriftStep } from "./pipeline";

vi.mock("../notify", () => ({ notify: vi.fn() }));
vi.mock("./db-container", async (orig) => ({ ...(await orig<typeof import("./db-container")>()), dbDrift: vi.fn() }));

const target = { composeArgs: ["-f", "x.yml"], service: "db-prod" as const, expect: { project: "clockify", volume: "clockify_db-prod" } };
const drifted = { container: "a".repeat(64), fields: ["oomScoreAdj" as const], text: "oomScoreAdj want -900 have 0" };

describe("db-drift step", () => {
  beforeEach(() => vi.clearAllMocks());

  it("on the real deploy path (no injected notifier) a drift calls the real notifier, whatever the environment says", async () => {
    vi.stubEnv("HOURGLASS_NO_NOTIFY", "1");
    vi.mocked(dbDrift).mockResolvedValue(drifted);
    const log = vi.fn();
    const r = await dbDriftStep(target, log);
    expect(notify).toHaveBeenCalledWith("Hourglass deploy: db-prod drift", expect.stringContaining("oomScoreAdj want -900 have 0"));
    expect(r.note).toBe("db-prod drift: oomScoreAdj");
    expect(log).toHaveBeenCalledWith(expect.stringContaining("db-reconcile (CLK-98)"));
  });

  it("an injected notifier replaces the real one", async () => {
    vi.mocked(dbDrift).mockResolvedValue(drifted);
    const send = vi.fn();
    await dbDriftStep(target, vi.fn(), send);
    expect(send).toHaveBeenCalledOnce();
    expect(notify).not.toHaveBeenCalled();
  });

  it("a matching db-prod notifies nobody and adds no note", async () => {
    vi.mocked(dbDrift).mockResolvedValue({ ...drifted, fields: [], text: "" });
    const r = await dbDriftStep(target, vi.fn());
    expect(r).toEqual({ summary: "db-prod matches compose", note: "" });
    expect(notify).not.toHaveBeenCalled();
  });
});
