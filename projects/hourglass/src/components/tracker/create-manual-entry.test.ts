// @vitest-environment jsdom
// CLK-423: one entry id per entry the person means to add, sent with every try until the server has answered for good.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createEntryAction } from "@/app/(app)/tracker/actions";
import { createManualEntry, type NewManualEntry } from "./create-manual-entry";

vi.mock("@/app/(app)/tracker/actions", () => ({ createEntryAction: vi.fn() }));

type Answer = Awaited<ReturnType<typeof createEntryAction>>;
const STORED: Answer = { ok: true, value: { durationSeconds: 3600 } };
const ASKED: Answer = { ok: false, code: "confirm", error: "Confirm this entry first.", concerns: { future: true, overlap: null } };
const REFUSED: Answer = { ok: false, code: "invalid", error: "No." };

const lost = () => vi.mocked(createEntryAction).mockRejectedValueOnce(new TypeError("Failed to fetch"));
const empty = () => vi.mocked(createEntryAction).mockResolvedValueOnce(undefined as never);
const answers = (a: Answer) => vi.mocked(createEntryAction).mockResolvedValueOnce(a);
const sentIds = () => vi.mocked(createEntryAction).mock.calls.map(([input]) => input.id);

let n = 0;
/** Values no earlier test used: what is still unsettled outlives a test, as it outlives a form. */
const entry = (over: Partial<NewManualEntry> = {}): NewManualEntry => ({
  description: `Call ${++n}`,
  billable: false,
  startAt: new Date("2026-12-01T09:00:00Z"),
  endAt: new Date("2026-12-01T10:00:00Z"),
  project: null,
  tags: [],
  confirmed: false,
  ...over,
});

beforeEach(() => {
  vi.mocked(createEntryAction).mockReset();
});

describe("the id of a new entry", () => {
  it.each([
    ["no answer", lost],
    ["an empty answer", empty],
    ["a question", () => answers(ASKED)],
  ])("is kept after %s", async (_name, first) => {
    const add = entry();
    first();
    answers(STORED);
    await createManualEntry(add);
    await createManualEntry({ ...add, confirmed: true });

    const [a, b] = sentIds();
    expect(a).toMatch(/^[0-9a-f-]{36}$/);
    expect(b).toBe(a);
  });

  it.each([
    ["it was stored", STORED],
    ["it was refused", REFUSED],
  ])("is new for the same values after %s", async (_name, answer) => {
    const add = entry();
    answers(answer);
    answers(STORED);
    await createManualEntry(add);
    await createManualEntry(add);

    const [a, b] = sentIds();
    expect(b).not.toBe(a);
  });

  it.each([
    ["description", { description: "Other" }],
    ["billable flag", { billable: true }],
    ["start", { startAt: new Date("2026-12-01T08:00:00Z") }],
    ["end", { endAt: new Date("2026-12-01T11:00:00Z") }],
    ["project", { project: { id: "p1" } }],
    ["tags", { tags: [{ id: "t1" }] }],
  ])("is new when the %s changed after no answer", async (_name, change) => {
    const add = entry();
    lost();
    answers(STORED);
    await createManualEntry(add);
    await createManualEntry({ ...add, ...change });

    const [a, b] = sentIds();
    expect(b).not.toBe(a);
  });

  // The calendar's dialog can be closed while its save is unanswered, and another entry added.
  it("stays with its add when the answer to an earlier one arrives after it", async () => {
    let answerFirst!: (a: Answer) => void;
    vi.mocked(createEntryAction).mockImplementationOnce(() => new Promise((resolve) => (answerFirst = resolve)));
    const first = createManualEntry(entry());
    const second = entry();
    lost();
    await createManualEntry(second);
    answerFirst(STORED);
    await first;
    answers(STORED);
    await createManualEntry(second);

    const [, sent, again] = sentIds();
    expect(again).toBe(sent);
  });

  it("is left out where the browser can't make one, and the add still goes", async () => {
    vi.stubGlobal("crypto", {});
    answers(STORED);
    const r = await createManualEntry(entry());
    vi.unstubAllGlobals();

    expect(r).toEqual({ ok: true, seconds: 3600 });
    expect(sentIds()).toEqual([undefined]);
  });
});
