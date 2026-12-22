import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyLiveMemory } from "../deploy/db-container";
import { LockLostError } from "../lock";
import { deployDevelopment } from "./develop";
import { runLogged } from "./exec";

vi.mock("./exec");
vi.mock("../deploy/db-container");

const SHA = "aaaaaaaaaaaa1111111111111111111111111111";
const lostError = () => new LockLostError("cd", "connection-closed", "the holding connection closed");

const commands = () => vi.mocked(runLogged).mock.calls.map(([cmd, args]) => `${cmd} ${args.join(" ")}`);

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(runLogged).mockResolvedValue({ code: 0, tail: "" });
  vi.mocked(applyLiveMemory).mockResolvedValue("unchanged");
});

/** An assertHeld that passes `passes` times, then reports the lock lost. */
const heldFor = (passes: number) => {
  let calls = 0;
  return vi.fn(async () => {
    if (++calls > passes) throw lostError();
  });
};

describe("deployDevelopment guards each mutating step with the cd lock (CLK-233)", () => {
  it("T10: a lost lock before migrate stops before db:migrate, memory and the swap", async () => {
    const out = await deployDevelopment(SHA, "/src", "/log", () => {}, heldFor(0));
    expect(out).toMatchObject({ result: "lost", failedStep: "migrate", note: expect.stringContaining("was lost") });
    expect(commands().some((c) => c.includes("db:migrate"))).toBe(false);
    expect(commands().some((c) => c.includes("compose"))).toBe(false);
    expect(applyLiveMemory).not.toHaveBeenCalled();
  });

  it("T10: a lost lock before memory stops after migrate", async () => {
    const out = await deployDevelopment(SHA, "/src", "/log", () => {}, heldFor(1));
    expect(out).toMatchObject({ result: "lost", failedStep: "memory" });
    expect(commands().some((c) => c.includes("db:migrate"))).toBe(true);
    expect(applyLiveMemory).not.toHaveBeenCalled();
    expect(commands().some((c) => c.includes("compose"))).toBe(false);
  });

  it("T10: a lost lock before the swap stops after migrate and memory, without `up`", async () => {
    const out = await deployDevelopment(SHA, "/src", "/log", () => {}, heldFor(2));
    expect(out).toMatchObject({ result: "lost", failedStep: "swap" });
    expect(commands().some((c) => c.includes("db:migrate"))).toBe(true);
    expect(applyLiveMemory).toHaveBeenCalledTimes(1);
    expect(commands().some((c) => c.includes(" up "))).toBe(false);
  });

  it("an assertHeld error that is not a lost lock stays a failed attempt", async () => {
    const out = await deployDevelopment(SHA, "/src", "/log", () => {}, async () => {
      throw new Error("boom");
    });
    expect(out).toMatchObject({ result: "failed", note: "boom" });
  });
});
