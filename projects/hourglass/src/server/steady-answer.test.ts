import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ANSWER_FLOOR_MS, noEarlierThan } from "./steady-answer";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

/** When `work` is answered, in ms after the call, and with what. */
async function answered(work: () => Promise<unknown>) {
  const start = Date.now();
  const answer = noEarlierThan(ANSWER_FLOOR_MS, work).then(
    (value) => ({ value, at: Date.now() - start }),
    (error: unknown) => ({ error, at: Date.now() - start }),
  );
  await vi.runAllTimersAsync();
  return answer;
}
const after = <T>(ms: number, act: () => T) => new Promise<void>((resolve) => setTimeout(resolve, ms)).then(act);

describe("noEarlierThan", () => {
  it("holds a quick answer until the floor", async () => {
    expect(await answered(async () => "quick")).toEqual({ value: "quick", at: ANSWER_FLOOR_MS });
    expect(await answered(() => after(ANSWER_FLOOR_MS - 1, () => "nearly"))).toEqual({ value: "nearly", at: ANSWER_FLOOR_MS });
  });

  it("holds an error until the floor, one thrown before the first await too", async () => {
    const error = new Error("failed");
    const fail = () => {
      throw error;
    };
    expect(await answered(async () => fail())).toEqual({ error, at: ANSWER_FLOOR_MS });
    expect(await answered(fail)).toEqual({ error, at: ANSWER_FLOOR_MS });
  });

  it("adds nothing to a slow answer", async () => {
    expect(await answered(() => after(ANSWER_FLOOR_MS + 200, () => "slow"))).toEqual({ value: "slow", at: ANSWER_FLOOR_MS + 200 });
  });
});
