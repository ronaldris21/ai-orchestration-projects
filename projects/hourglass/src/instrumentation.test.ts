import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { register } from "./instrumentation";

const calls = vi.hoisted(() => ({ exitBoot: vi.fn(), startPurger: vi.fn(), startBilling: vi.fn(), installLogging: vi.fn() }));
vi.mock("./instrumentation-node", async (original) => ({ ...(await original<typeof import("./instrumentation-node")>()), ...calls }));

beforeEach(() => {
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  vi.stubEnv("APP_ENV", "production");
  vi.stubEnv("AUTH_RATE_LIMIT_PROFILE", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("a billing setting at boot", () => {
  it("that is not allowed here stops the server, and is named", async () => {
    vi.stubEnv("BILLING_PROVIDER", "fake");
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    // The real exit never returns. Here the error is thrown on, so nothing after it starts.
    await expect(register()).rejects.toThrow("BILLING_PROVIDER");
    expect(calls.exitBoot).toHaveBeenCalledOnce();
    expect(calls.startPurger).not.toHaveBeenCalled();
    expect(calls.startBilling).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/refusing to start: .*BILLING_PROVIDER/));
  });

  it("left empty changes nothing", async () => {
    vi.stubEnv("BILLING_PROVIDER", "");
    await register();
    expect(calls.exitBoot).not.toHaveBeenCalled();
    expect(calls.startBilling).toHaveBeenCalledOnce();
  });
});
