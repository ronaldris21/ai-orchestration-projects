import { afterEach, describe, expect, it, vi } from "vitest";

/** The module as a freshly loaded page has it: nothing in memory, only what storage holds. */
async function page() {
  vi.resetModules();
  return import("./billable-toggled");
}

function storage(initial: Record<string, string> = {}) {
  const kept = new Map(Object.entries(initial));
  vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
}

afterEach(() => vi.unstubAllGlobals());

describe("billable toggles", () => {
  it("remembers a toggled entry across a reload, and no other", async () => {
    storage();
    (await page()).markBillableToggled("a");
    const reloaded = await page();
    expect([reloaded.wasBillableToggled("a"), reloaded.wasBillableToggled("b")]).toEqual([true, false]);
  });

  it("a copy of a toggled entry is toggled too, a copy of an untouched one isn't", async () => {
    storage();
    const p = await page();
    p.markBillableToggled("a");
    p.copyBillableToggle("a", "copy");
    p.copyBillableToggle("b", "other");
    expect([p.wasBillableToggled("copy"), p.wasBillableToggled("other")]).toEqual([true, false]);
  });

  it("drops the oldest mark beyond 500", async () => {
    storage();
    const p = await page();
    for (let i = 0; i <= 500; i++) p.markBillableToggled(`e${i}`);
    const reloaded = await page();
    expect([reloaded.wasBillableToggled("e0"), reloaded.wasBillableToggled("e1"), reloaded.wasBillableToggled("e500")]).toEqual([false, true, true]);
  });

  it.each(["not json", '{"a":1}'])("reads stored %s as no marks", async (raw) => {
    storage({ "hourglass:billable-toggled": raw });
    expect((await page()).wasBillableToggled("a")).toBe(false);
  });

  it("still remembers within the page when storage is refused", async () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("refused");
      },
      setItem: () => {
        throw new Error("refused");
      },
    });
    const p = await page();
    p.markBillableToggled("a");
    expect(p.wasBillableToggled("a")).toBe(true);
  });
});
