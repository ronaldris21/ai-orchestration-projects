import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { register } from "./instrumentation";

const calls = vi.hoisted(() => ({ exitBoot: vi.fn(), startPurger: vi.fn(), startMail: vi.fn(), startBilling: vi.fn(), installLogging: vi.fn() }));
vi.mock("./instrumentation-node", async (original) => ({ ...(await original<typeof import("./instrumentation-node")>()), ...calls }));

beforeEach(() => {
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  vi.stubEnv("APP_ENV", "production");
  vi.stubEnv("AUTH_RATE_LIMIT_PROFILE", "");
  vi.stubEnv("EMAIL_TRANSPORT", "");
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

describe("an email setting at boot", () => {
  it.each([
    ["the mailbox in production", { EMAIL_TRANSPORT: "mailbox" }, /EMAIL_TRANSPORT=mailbox is not allowed/],
    ["the mailbox where APP_ENV is not set", { EMAIL_TRANSPORT: "mailbox", APP_ENV: undefined }, /EMAIL_TRANSPORT=mailbox is not allowed/],
    ["the mailbox in an unknown environment", { EMAIL_TRANSPORT: "mailbox", APP_ENV: "staging" }, /EMAIL_TRANSPORT=mailbox is not allowed/],
    ["the mailbox in the deploy rehearsal", { EMAIL_TRANSPORT: "mailbox", APP_ENV: "rehearsal" }, /EMAIL_TRANSPORT must be unset/],
    ["a provider without its settings", { EMAIL_TRANSPORT: "http" }, /EMAIL_HTTP_URL, EMAIL_HTTP_KEY, EMAIL_FROM/],
  ])("%s stops the server, and is named", async (_what, env, message) => {
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(register()).rejects.toThrow(message);
    expect(calls.exitBoot).toHaveBeenCalledOnce();
    expect(calls.startPurger).not.toHaveBeenCalled();
    expect(calls.startMail).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/refusing to start: .*EMAIL_/));
  });

  it("unset changes nothing, and the worker starts", async () => {
    await register();
    expect(calls.exitBoot).not.toHaveBeenCalled();
    expect(calls.startMail).toHaveBeenCalledOnce();
  });
});
