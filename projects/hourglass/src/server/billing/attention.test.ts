import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { billingHealth, checkInbox, watchBilling } from "./attention";
import type { InboxNumbers } from "./inbox";
import type { BillingEvent } from "./sync";

const MINUTE = 60_000;
const GOOD: InboxNumbers = { oldestDueSeconds: null, gaveUpLastDay: 0, unassignedLastDay: 0 };
let log: BillingEvent[];
const forget = () => Reflect.deleteProperty(globalThis, Symbol.for("billing.attention"));
beforeEach(() => {
  vi.useFakeTimers();
  forget();
  log = [];
});
afterEach(() => {
  forget();
  vi.useRealTimers();
});
const check = (numbers: Partial<InboxNumbers> = {}) => checkInbox(async () => ({ ...GOOD, ...numbers }), (e) => void log.push(e));
const unreadable = () => checkInbox(() => Promise.reject(Object.assign(new Error("canary7f3a"), { code: "57014" })), (e) => void log.push(e));

describe("whether billing is all right", () => {
  it("is yes while nothing is watched, and before the first count", () => {
    expect(billingHealth()).toEqual({ ok: true });
    vi.advanceTimersByTime(60 * MINUTE);
    expect(billingHealth()).toEqual({ ok: true });
    watchBilling(true);
    expect(billingHealth()).toEqual({ ok: true });
  });

  it("is no when the jobs could not be started", () => {
    watchBilling(false);
    expect(billingHealth()).toEqual({ ok: false });
  });

  it.each<[string, Partial<InboxNumbers>, boolean]>([
    ["nothing is wrong", {}, true],
    ["an event is a little late", { oldestDueSeconds: 15 * 60 }, true],
    ["an event is late for over 15 minutes", { oldestDueSeconds: 15 * 60 + 1 }, false],
    ["an event gave up", { gaveUpLastDay: 1 }, false],
    ["a payment couldn't be assigned", { unassignedLastDay: 1 }, false],
  ])("when %s", async (_, numbers, ok) => {
    watchBilling(true);
    await check(numbers);
    expect(billingHealth()).toEqual({ ok });
    expect(log).toHaveLength(ok ? 0 : 1);
    await check();
    expect(billingHealth()).toEqual({ ok: true });
  });

  it("is no when the numbers can't be read, and the job still fails as before", async () => {
    watchBilling(true);
    await expect(unreadable()).rejects.toThrow();
    expect(billingHealth()).toEqual({ ok: false });
    expect(log).toEqual([{ evt: "billing_attention", code: "sqlstate-57014" }]);
  });

  it("is no when nobody has counted for 10 minutes, also if the first count never came", async () => {
    watchBilling(true);
    vi.advanceTimersByTime(10 * MINUTE);
    expect(billingHealth()).toEqual({ ok: false });
    await check();
    vi.advanceTimersByTime(10 * MINUTE - 1);
    expect(billingHealth()).toEqual({ ok: true });
    vi.advanceTimersByTime(1);
    expect(billingHealth()).toEqual({ ok: false });
  });
});

describe("billing_attention", () => {
  it("carries the counts and the age, and no id", async () => {
    await check({ gaveUpLastDay: 2, unassignedLastDay: 1, oldestDueSeconds: 30 });
    expect(log).toEqual([{ evt: "billing_attention", gaveUpLastDay: 2, unassignedLastDay: 1, oldestDueSeconds: 30 }]);
  });

  it("is written once when it turns wrong, then once an hour while it stays wrong", async () => {
    for (let minute = 0; minute <= 120; minute++) {
      // What is wrong may change meanwhile, and it may not be readable either.
      if (minute % 2) await unreadable().catch(() => {});
      else await check({ gaveUpLastDay: minute + 1 });
      if (minute === 59) expect(log).toHaveLength(1);
      vi.advanceTimersByTime(MINUTE);
    }
    expect(log.map((e) => e.gaveUpLastDay)).toEqual([1, 61, 121]);
  });

  it("is written again at once when it was right in between", async () => {
    await check({ gaveUpLastDay: 1 });
    await check();
    await check({ gaveUpLastDay: 1 });
    expect(log).toHaveLength(2);
  });
});
