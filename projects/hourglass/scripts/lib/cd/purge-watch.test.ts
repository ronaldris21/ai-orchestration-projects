import { describe, expect, it } from "vitest";
import { createPurgeWatch } from "./purge-watch";

describe("the purge watch", () => {
  const setUp = () => {
    const notes: string[] = [];
    const overdue: Record<number, number | null> = { 3000: 0, 3100: 0, 3200: 0 };
    return { notes, overdue, watch: createPurgeWatch({ read: async (port) => overdue[port] ?? null, notify: (title, message) => void notes.push(`${title}: ${message}`) }) };
  };

  it("says nothing while every environment removes what is due, or does not say", async () => {
    const { notes, overdue, watch } = setUp();
    await watch();
    overdue[3200] = null;
    await watch();
    expect(notes).toEqual([]);
  });

  it("notifies once per environment, and again only after it was fine in between", async () => {
    const { notes, overdue, watch } = setUp();
    overdue[3200] = 2;
    await watch();
    await watch();
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatch(/production/);
    expect(notes[0]).toMatch(/2 deleted workspaces/);
    // Down for a moment: still the same alert.
    overdue[3200] = null;
    await watch();
    overdue[3200] = 2;
    overdue[3100] = 1;
    await watch();
    expect(notes).toHaveLength(2);
    expect(notes[1]).toMatch(/testing.*1 deleted workspace /);
    overdue[3200] = 0;
    await watch();
    overdue[3200] = 1;
    await watch();
    expect(notes).toHaveLength(3);
  });

  it("never stops the loop it runs in", async () => {
    const failing = createPurgeWatch({
      read: async () => 1,
      notify: () => {
        throw new Error("no notifier");
      },
    });
    await expect(failing()).resolves.toBeUndefined();
  });
});
