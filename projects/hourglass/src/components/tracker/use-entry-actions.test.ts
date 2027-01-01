// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { updateEntryAction } from "@/app/(app)/tracker/entry-actions";
import { applyEdits } from "./entry-edits";
import { fieldEdits } from "./entry-fields";
import type { EntryView } from "./entry-row";
import type { PickChange } from "./picker-options";
import type { TagRef } from "./picker-types";
import { useEntryActions } from "./use-entry-actions";

vi.mock("@/app/(app)/tracker/entry-actions", () => ({ updateEntryAction: vi.fn() }));
vi.mock("@/app/(app)/tracker/picker-actions", () => ({ createPickerProjectAction: vi.fn(), createPickerTagAction: vi.fn() }));

const [office, design, urgent, travel]: TagRef[] = ["Office", "Design", "Urgent", "Travel"].map((name) => ({ id: name.toLowerCase(), name, color: "#000000" }));

const listed = (tags: TagRef[]): EntryView => ({
  id: "e1",
  description: "Deep work",
  billable: false,
  startedAt: new Date("2026-12-01T09:00:00Z"),
  endedAt: new Date("2026-12-01T10:00:00Z"),
  durationSeconds: 3600,
  project: null,
  tags,
});

type Answer = Awaited<ReturnType<typeof updateEntryAction>>;
const saved = { ok: true, value: { billable: false } } as Answer;
const refused = { ok: false, code: "invalid", error: "Tag is archived" } as Answer;
const offline = () => Promise.reject(new TypeError("Failed to fetch"));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

/** One list row as the tracker draws it: each pick starts from what the row shows, and the server answers in order. */
function row(tags: TagRef[]) {
  const entry = listed(tags);
  const hook = renderHook(() => useEntryActions());
  const shown = (list: EntryView = entry) => applyEdits([list], hook.result.current.edits)[0]!;
  const answers: (() => void)[] = [];
  const sent: Promise<unknown>[] = [];
  const pick = (change: PickChange, answer: () => Promise<Answer>) => {
    vi.mocked(updateEntryAction).mockImplementationOnce(() => new Promise((resolve, reject) => answers.push(() => void answer().then(resolve, reject))));
    act(() => fieldEdits(shown(), (c) => void sent.push(hook.result.current.actions.change(shown(), c))).pick(change));
  };
  const answer = () =>
    act(async () => {
      answers.splice(0).forEach((send) => send());
      await Promise.all(sent);
    });
  const names = (list?: EntryView) => shown(list).tags.map((t) => t.name).sort();
  return { pick, answer, names };
}

const ok = () => Promise.resolve(saved);
const no = () => Promise.resolve(refused);

describe("a refused pick on a list row (CLK-433)", () => {
  it.each([
    ["lost to the network", offline],
    ["refused by the server", no],
  ])("does not show a tag whose add was %s while a later pick was saved", async (_name, failure) => {
    const { pick, answer, names } = row([office!]);
    pick({ tags: [office!, design!] }, failure);
    pick({ tags: [office!, design!, urgent!] }, ok);
    await answer();
    expect(names()).toEqual(["Office", "Urgent"]);
  });

  it("shows a tag again whose removal was lost while a later pick was saved", async () => {
    const { pick, answer, names } = row([office!]);
    pick({ tags: [] }, offline);
    pick({ tags: [urgent!] }, ok);
    await answer();
    expect(names()).toEqual(["Office", "Urgent"]);
  });

  it("keeps a saved tag when the next pick is refused", async () => {
    const { pick, answer, names } = row([office!]);
    pick({ tags: [office!, design!] }, ok);
    await answer();
    pick({ tags: [office!, design!, urgent!] }, no);
    await answer();
    expect(names()).toEqual(["Design", "Office"]);
  });

  it("keeps a saved tag when a project pick after it is refused", async () => {
    const { pick, answer, names } = row([office!]);
    pick({ tags: [office!, design!] }, ok);
    await answer();
    pick({ project: { id: "p1", name: "Site", color: "#000000", billableByDefault: false, clientId: null, clientName: null } }, no);
    await answer();
    expect(names()).toEqual(["Design", "Office"]);
  });

  it.each([
    ["its only pick is refused", [[[office!, design!], no]]],
    ["every pick is refused", [[[office!, design!], no], [[office!, design!, urgent!], offline]]],
  ] as const)("shows the list's tags when %s", async (_name, picks) => {
    const { pick, answer, names } = row([office!]);
    for (const [tags, result] of picks) pick({ tags: [...tags] }, result);
    await answer();
    expect(names(listed([travel!]))).toEqual(["Travel"]);
  });
});
