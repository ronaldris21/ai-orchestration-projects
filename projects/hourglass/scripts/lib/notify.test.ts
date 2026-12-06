import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it, vi } from "vitest";
import { notify } from "./notify";

vi.mock("node:child_process", () => ({ spawnSync: vi.fn() }));
vi.mock("node:fs", () => ({ existsSync: () => true }));
vi.mock("./cd/exec", () => ({ mainCheckout: () => "/main" }));

describe("notify", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("calls the team's notification tool with masked text, and no environment variable silences it", () => {
    vi.stubEnv("HOURGLASS_NO_NOTIFY", "1");
    vi.spyOn(console, "error").mockImplementation(() => {});
    notify("Hourglass deploy: db-prod drift", "settings differ");
    expect(spawnSync).toHaveBeenCalledWith("/main/ai-setup/bin/notify", ["Hourglass deploy: db-prod drift", "settings differ"], expect.objectContaining({ timeout: 15_000 }));
  });
});
