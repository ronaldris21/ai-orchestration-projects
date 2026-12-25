// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement, memo } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PREFERENCES } from "@/lib/format";
import { FormatProvider } from "@/lib/format/provider";
import { EntryListView } from "./entry-list-view";
import type { EntryView } from "./entry-row";
import { TimerRunningProvider, useTimerRunning } from "./timer-running";

/** The ids of the rows that rendered, in order: a row whose entry object is the same as before does not. */
const rendered = vi.hoisted(() => [] as string[]);
/** How often the list was grouped into weeks and days, which costs more than the rows that are kept. */
const grouped = vi.hoisted(() => ({ times: 0 }));
vi.mock("@/lib/time", async (original) => {
  const time = await original<typeof import("@/lib/time")>();
  return { ...time, groupEntriesByWeekAndDay: (...args: Parameters<typeof time.groupEntriesByWeekAndDay>) => (grouped.times++, time.groupEntriesByWeekAndDay(...args)) };
});
vi.mock("./entry-row", () => ({
  EntryRow: memo(function Row({ entry }: { entry: EntryView }) {
    rendered.push(entry.id);
    return createElement("li", { "data-testid": "entry-row" }, entry.description);
  }),
}));

const now = new Date("2026-12-05T18:00:00Z");
const entry = (id: string, start: string, description = id): EntryView => ({
  id,
  description,
  billable: false,
  startedAt: new Date(start),
  endedAt: new Date(new Date(start).getTime() + 60_000),
  durationSeconds: 60,
  project: null,
  tags: [],
});

const recent = () => [entry("a", "2026-12-05T09:00:00Z"), entry("b", "2026-12-04T09:00:00Z")];
const old = () => entry("c", "2026-11-12T09:00:00Z");
type ListPage = { entries: EntryView[]; from: string; hasOlder: boolean; workspaceId: string; readAt: number };
/** Stands in for the server's clock: a page made later was read later. */
let clock = 0;
const page = (entries: EntryView[], from: string, hasOlder = false): ListPage => ({ entries, from, hasOlder, workspaceId: "w", readAt: ++clock });
const serverPage = (entries = recent()) => page(entries, "2026-11-23", true);
const answer = (value: ListPage) => ({ ok: true as const, value });
const failed = { ok: false as const };

/** Stands in for the timer bar. */
function StopTimer() {
  const { setRunning } = useTimerRunning();
  return createElement("button", { onClick: () => setRunning(false) }, "stop timer");
}

type Loads = { loadOlder?: () => Promise<ReturnType<typeof answer>>; loadSince: () => Promise<ReturnType<typeof answer> | typeof failed>; running?: boolean };

function show({ loadOlder, loadSince, running = false }: Loads) {
  const tree = (firstPage: ListPage) =>
    createElement(
      TimerRunningProvider,
      { initial: running },
      createElement(StopTimer),
      createElement(
        FormatProvider,
        { prefs: { ...DEFAULT_PREFERENCES, timeZone: "UTC" } },
        createElement(EntryListView, { firstPage, loadOlder: loadOlder ?? (async () => failed), loadSince, now }),
      ),
    );
  const view = render(tree(serverPage()));
  return { serve: (next: ListPage) => act(async () => view.rerender(tree(next))) };
}

const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));
const focus = () => act(async () => void window.dispatchEvent(new Event("focus")));

afterEach(() => {
  cleanup();
  rendered.length = 0;
});

describe("Load more", () => {
  const refused = () => Object.assign(new Error("hidden"), { digest: "WORKSPACE_CHANGED" });

  it("says under the button why it was refused, adds nothing, and forgets that at the next press", async () => {
    let answers: () => Promise<ReturnType<typeof answer>> = async () => {
      throw refused();
    };
    show({ loadOlder: () => answers(), loadSince: async () => failed });
    await press("Load more");
    expect(screen.getByRole("alert").textContent).toMatch(/^Couldn't load more entries: this page shows another workspace/);
    expect(screen.getAllByTestId("entry-row")).toHaveLength(2);

    answers = async () => answer(page([old()], "2026-11-09"));
    await press("Load more");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getAllByTestId("entry-row")).toHaveLength(3);
  });

  it("stays silent when the read on focus is refused", async () => {
    show({
      loadSince: async () => {
        throw refused();
      },
    });
    await focus();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getAllByTestId("entry-row")).toHaveLength(2);
  });
});

describe("reading the list again", () => {
  it("renders only the rows that changed", async () => {
    const [a, b] = recent();
    show({ loadSince: async () => answer(serverPage([a!, { ...b!, description: "renamed elsewhere" }])) });
    rendered.length = 0;
    await focus();
    expect(rendered).toEqual(["b"]);
  });

  it("does not group the list again when a read changes nothing", async () => {
    show({ loadSince: async () => answer(serverPage()) });
    grouped.times = 0;
    await focus();
    expect(grouped.times).toBe(0);
  });

  it("renders only the new row after a write to a list that used Load more", async () => {
    const added = () => entry("d", "2026-12-05T11:00:00Z");
    const { serve } = show({
      loadOlder: async () => answer(page([old()], "2026-11-09")),
      loadSince: async () => answer(page([added(), ...recent(), old()], "2026-11-09")),
    });
    await press("Load more");
    rendered.length = 0;
    await serve(serverPage([added(), ...recent()]));
    expect(rendered).toEqual(["d"]);
  });

  it("shows the newer of a read and a write's page, whichever reaches the screen first (CLK-413)", async () => {
    const [a, b] = recent();
    const writes = serverPage(); // read by the server before the read below, on screen after it
    const { serve } = show({ loadSince: async () => answer(serverPage([a!, { ...b!, description: "saved since" }])) });
    const rows = () => screen.getAllByTestId("entry-row").map((r) => r.textContent);
    await focus();
    await serve(writes);
    expect(rows()).toEqual(["a", "saved since"]);
    await serve(serverPage()); // a later write's page
    expect(rows()).toEqual(["a", "b"]);
  });

  it("drops an answer from another workspace, after a focus and for Load more", async () => {
    const elsewhere = () => ({ ...page([entry("x", "2026-12-05T10:00:00Z")], "2026-11-09"), workspaceId: "other" });
    show({ loadOlder: async () => answer(elsewhere()), loadSince: async () => answer(elsewhere()) });
    await focus();
    await press("Load more");
    expect(screen.getAllByTestId("entry-row").map((r) => r.textContent)).toEqual(["a", "b"]);
    expect(screen.getByRole("button", { name: "Load more" })).toBeTruthy();
  });

  it("holds the running card while the read after a stop fails, and lets it go once one succeeds", async () => {
    const server: { read?: ListPage } = {};
    const empty = () => page([], "2026-11-09");
    const { serve } = show({ running: true, loadOlder: async () => answer(empty()), loadSince: async () => (server.read ? answer(server.read) : failed) });
    await serve(page([], "2026-11-23", true));
    await press("Load more");
    await press("stop timer");
    await serve(page([], "2026-11-23", true));
    expect(screen.getByTestId("entry-list-empty").textContent).toContain("Your timer is running");

    server.read = empty();
    await focus();
    expect(screen.getByTestId("entry-list-empty").textContent).toContain("No time tracked yet");
  });

  it("keeps the empty-range line over a focus that changes nothing", async () => {
    show({
      loadOlder: async () => answer(page([], "2026-11-09", true)),
      loadSince: async () => answer(page(recent(), "2026-11-09", true)),
    });
    await press("Load more");
    const line = screen.getByRole("status").textContent;
    await focus();
    expect(screen.getByRole("status").textContent).toBe(line);
  });

  it("drops the empty-range line when a focus finds an entry in the range", async () => {
    show({
      loadOlder: async () => answer(page([], "2026-11-09", true)),
      loadSince: async () => answer(page([...recent(), old()], "2026-11-09", true)),
    });
    await press("Load more");
    await focus();
    expect(screen.queryByRole("status")).toBeNull();
  });
});
