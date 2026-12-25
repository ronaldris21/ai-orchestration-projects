import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DEFAULT_PREFERENCES, type DisplayPrefs } from "@/lib/format";
import { FormatProvider } from "@/lib/format/provider";
import { EntryListView } from "./entry-list-view";
import { TimerRunningProvider } from "./timer-running";
import type { EntryView } from "./entry-row";

const now = new Date("2026-12-05T18:00:00Z");
const entry = (id: string, start: string, seconds: number, extra: Partial<EntryView> = {}): EntryView => ({
  id,
  description: "",
  billable: false,
  startedAt: new Date(start),
  endedAt: new Date(new Date(start).getTime() + seconds * 1000),
  durationSeconds: seconds,
  project: null,
  tags: [],
  ...extra,
});

function render(entries: EntryView[], hasOlder = false, timerRunning = false, chosen: Partial<DisplayPrefs> = {}) {
  const prefs = { ...DEFAULT_PREFERENCES, timeZone: "UTC", ...chosen };
  const html = renderToStaticMarkup(
    createElement(
      TimerRunningProvider,
      { initial: timerRunning },
      createElement(FormatProvider, { prefs }, createElement(EntryListView, { firstPage: { entries, from: "2026-11-23", hasOlder, workspaceId: "w", readAt: 0 }, loadOlder: async () => ({ ok: false as const }), loadSince: async () => ({ ok: false as const }), now })),
    ),
  );
  const texts = (testId: string) => [...html.matchAll(new RegExp(`data-testid="${testId}"[^>]*>([^<]*)<`, "g"))].map((m) => m[1]);
  return { html, texts };
}

describe("EntryListView", () => {
  it("groups 3 entries across 2 days with day and week totals", () => {
    const { html, texts } = render([
      entry("a", "2026-12-05T09:00:00Z", 3600, { description: "Write report", billable: true }),
      entry("b", "2026-12-04T09:00:00Z", 1800),
      entry("c", "2026-12-04T13:00:00Z", 900),
    ]);
    expect(html.match(/data-testid="entry-row"/g)).toHaveLength(3);
    expect(texts("day-total")).toEqual(["1:00:00", "0:45:00"]);
    expect(texts("week-total")).toEqual(["1:45:00"]);
    expect(texts("entry-duration")).toEqual(["1:00:00", "0:15:00", "0:30:00"]);
    expect(html.indexOf("Today")).toBeLessThan(html.indexOf("Yesterday"));
    expect(html).toContain("This week");
    expect(html).toContain("Write report");
    expect(html).toContain("(no description)");
    expect(html.match(/aria-label="Billable"/g)).toHaveLength(3);
    expect(html.match(/aria-label="Billable"[^>]*aria-pressed="true"|aria-pressed="true"[^>]*aria-label="Billable"/g)).toHaveLength(1);
    expect(html).toContain("9:00 AM – 10:00 AM");
  });

  it("shows a row's project as a dot, the name and the client, with tag chips", () => {
    const { html } = render([
      entry("a", "2026-12-05T09:00:00Z", 3600, {
        project: { id: "p1", name: "Website redesign", color: "#16a34a", clientName: "Northwind" },
        tags: [
          { id: "t1", name: "Urgent" },
          { id: "t2", name: "Design" },
          { id: "t3", name: "Review" },
        ],
      }),
      entry("b", "2026-12-04T09:00:00Z", 1800, { project: { id: "p2", name: "Internal", color: "#475569", clientName: null } }),
    ]);
    expect(html).toContain('data-color="#16a34a"');
    expect(html).toContain("Website redesign");
    expect(html).toContain("· Northwind");
    expect(html.match(/data-testid="tag-chip"/g)).toHaveLength(2);
    expect(html).toContain("+1");
    expect(html).not.toContain("· Internal");
  });

  it("splits weeks on the week start and marks entries that end on a later day", () => {
    const { html, texts } = render([
      entry("a", "2026-11-30T23:00:00Z", 7200),
      entry("b", "2026-11-29T10:00:00Z", 60),
    ]);
    expect(texts("week-total")).toEqual(["2:00:00", "0:01:00"]);
    expect(html).toContain("Last week");
    expect(html).toContain("Mon, Nov 30");
    expect(html).toMatch(/11:00 PM – 1:00 AM<sup[^>]*>\+1</);
  });

  it("shows rows, totals and week groups in the user's preferences", () => {
    const rows = [entry("a", "2026-12-05T13:00:00Z", 5400), entry("b", "2026-11-29T10:00:00Z", 1800)];
    const { html, texts } = render(rows, false, false, { weekStart: "sunday", dateFormat: "DD/MM/YYYY", timeFormat: "24h", durationFormat: "decimal" });
    expect(texts("entry-duration")).toEqual(["1.50", "0.50"]);
    expect(texts("day-total")).toEqual(["1.50", "0.50"]);
    // Sunday 29 Nov opens the week that holds today, so both rows are in "This week".
    expect(texts("week-total")).toEqual(["2.00"]);
    expect(html).toContain("This week");
    expect(html).not.toContain("Last week");
    expect(html).toContain("13:00 – 14:30");
    expect(html).toContain("Sun, 29 Nov");
  });

  it("shows the empty state to a brand-new user", () => {
    const { html } = render([]);
    expect(html).toContain("No time tracked yet");
    expect(html).toContain("Start the timer above, or switch to manual mode to add a past entry.");
    expect(html).not.toContain("Load more");
  });

  it("says the timer is running, not that nothing is tracked, when there are no entries and a timer runs", () => {
    const { html } = render([], false, true);
    expect(html).toContain('data-testid="entry-list-empty"');
    expect(html).toContain("Your timer is running");
    expect(html).toContain("The entry appears here when you stop it.");
    expect(html).not.toContain("No time tracked yet");
    expect(html).not.toContain("Start the timer above");
  });

  it("lists saved entries as usual while a timer runs", () => {
    const { html } = render([entry("a", "2026-12-05T09:00:00Z", 60)], false, true);
    expect(html).not.toContain("Your timer is running");
    expect(html.match(/data-testid="entry-row"/g)).toHaveLength(1);
  });

  it("offers older weeks when the last two are empty but older entries exist", () => {
    const { html } = render([], true);
    expect(html).toContain("Nothing tracked in the last two weeks.");
    expect(html).toContain("Load more");
  });

  it("ends the list instead of offering Load more when there is nothing older", () => {
    const rows = [entry("a", "2026-12-05T09:00:00Z", 60)];
    expect(render(rows).html).not.toContain("Load more");
    expect(render(rows).html).toContain("No older entries.");
    expect(render(rows, true).html).toContain("Load more");
    expect(render(rows, true).html).not.toContain("No older entries.");
  });
});
