// @vitest-environment jsdom
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { editedEndOffset, editEntryRange, rangeFields } from "@/lib/time";
import { useEditedFields } from "./edited-fields";

afterEach(cleanup);

const opened = { date: "2026-12-05", start: "09:00", end: "10:00" };
const newer = { date: "2026-12-04", start: "08:00", end: "11:00" };

function open(saved = opened) {
  const hook = renderHook((now) => useEditedFields(now), { initialProps: saved });
  return {
    now: () => hook.result.current,
    newer: (next: typeof opened = newer) => hook.rerender(next),
    type: (key: keyof typeof opened, text: string) => act(() => hook.result.current.type(key, text)),
    leave: (key: keyof typeof opened) => act(() => hook.result.current.leave(key)),
  };
}

describe("useEditedFields (CLK-418)", () => {
  it("shows and saves the newest values while nothing is typed", () => {
    const editor = open();
    editor.newer();
    expect(editor.now()).toMatchObject({ shown: newer, values: newer });
  });

  it.each(["date", "start", "end"] as const)("keeps a typed %s over newer values, and takes the rest from them", (key) => {
    const editor = open();
    editor.type(key, "typed");
    editor.newer();
    editor.leave(key);
    expect(editor.now()).toMatchObject({ shown: { ...newer, [key]: "typed" }, values: { ...newer, [key]: "typed" } });
  });

  it("asks for no change when the text is put back by hand, and follows the newest once that field is left", () => {
    const editor = open();
    editor.type("end", "10:3");
    editor.newer();
    editor.type("end", "10:00");
    expect(editor.now().shown.end).toBe("10:00");
    expect(editor.now().values.end).toBe("11:00");
    editor.leave("end");
    expect(editor.now().shown.end).toBe("11:00");
  });

  it("measures a change against what the field showed when typing began", () => {
    const editor = open();
    editor.newer();
    editor.type("start", "09:00"); // the opening text, but not what was on screen
    expect(editor.now().values.start).toBe("09:00");
  });
});

/** What the time editor works with after a newer read: the typed fields over the newest entry. */
describe("the range Save works with (CLK-418)", () => {
  const span = (from: string, to: string) => ({ startedAt: new Date(from), endedAt: new Date(to) });
  function after(zone: string, was: ReturnType<typeof span>, now: ReturnType<typeof span>, key: "date" | "start" | "end", text: string) {
    const hook = renderHook((entry) => useEditedFields(rangeFields(entry, zone)), { initialProps: was });
    act(() => hook.result.current.type(key, text));
    hook.rerender(now);
    const { values } = hook.result.current;
    return { offset: editedEndOffset(values, now, zone), range: editEntryRange(values, now, zone) };
  }
  const morning = span("2026-12-05T09:00:00Z", "2026-12-05T10:00:00Z");

  it("refuses a typed start that the newer end now lies before", () => {
    const { range } = after("UTC", morning, span("2026-12-05T07:00:00Z", "2026-12-05T08:00:00Z"), "start", "09:30");
    expect(range).toEqual({ ok: false, error: "End time must be after start time. For an entry that runs past midnight, type its duration instead." });
  });

  it("keeps the newer date under a typed time, to the newer second", () => {
    const { range } = after("UTC", morning, span("2026-12-04T09:00:07Z", "2026-12-04T10:00:09Z"), "end", "12:00");
    expect(range).toEqual({ ok: true, startAt: new Date("2026-12-04T09:00:07Z"), endAt: new Date("2026-12-04T12:00:00Z") });
  });

  it("counts the days of an entry that newly runs past midnight", () => {
    const { offset, range } = after("Asia/Tokyo", morning, span("2026-12-05T13:00:00Z", "2026-12-05T16:00:00Z"), "start", "23:00");
    expect(offset).toBe(1);
    expect(range).toEqual({ ok: true, startAt: new Date("2026-12-05T14:00:00Z"), endAt: new Date("2026-12-05T16:00:00Z") });
  });

  it("reads a typed time on the newer date, also one that the clock change skips there", () => {
    const winter = span("2026-12-05T14:00:00Z", "2026-12-05T15:00:00Z");
    const { range } = after("America/New_York", winter, span("2027-03-14T13:00:00Z", "2027-03-14T14:00:00Z"), "start", "02:30");
    expect(range).toMatchObject({ ok: false, field: "start" });
  });
});

/**
 * Every component with a form, a save on leaving or on Enter, or a Save label is in one of these lists. A new one is
 * red until it is in one: an editor of saved values takes the rule above, or waits in `STILL_TO_DO`.
 */
const USES_THE_RULE = ["components/tracker/entry-time-editor.tsx", "components/tracker/inline-edit.tsx"];

/** Editors that can still write an old value over a newer one. */
const STILL_TO_DO = [
  // CLK-419
  "components/tracker/start-editor.tsx",
  "components/catalog/inline-name-form.tsx",
  "components/projects/project-dialog.tsx",
  // Not in a ticket's criteria yet.
  "app/(app)/profile/profile-form.tsx",
  "app/(app)/settings/workspace-name-form.tsx",
  "components/rates/rate-editor.tsx",
];

const NOTHING_TO_OVERWRITE: Record<string, string> = {
  "app/(auth)/login/login-form.tsx": "no saved value",
  "app/(auth)/signup/signup-form.tsx": "creates",
  "app/account/delete/delete-account-form.tsx": "a password, never shown",
  "app/invite/[token]/accept-form.tsx": "creates",
  "app/welcome/create-workspace-form.tsx": "creates",
  "app/(app)/profile/password-form.tsx": "a new password, never shown",
  "app/(app)/profile/other-devices-form.tsx": "a button",
  "app/(app)/profile/download-entries.tsx": "a button",
  "app/(app)/settings/currency-form.tsx": "shows the saved currency until one is picked",
  "components/calendar/create-entry-dialog.tsx": "creates",
  "components/catalog/add-name-form.tsx": "creates",
  "components/team/invite-dialog.tsx": "creates",
  "components/tracker/manual-entry-form.tsx": "creates",
  "components/tracker/entry-confirm.tsx": "the buttons of an editor, no field",
  "components/tracker/entry-row.tsx": "names the overlap question's yes; its fields are the editors above",
  "components/tracker/picker-panel.tsx": "writes on a pick",
  "components/tracker/timer-bar.tsx": "saves a description only once it is typed",
  "components/timesheet/timesheet-cell.tsx": "saves only typed text, dropped when the cell changes",
  "components/reports/report-filters.tsx": "filters in the address",
  "components/reports/summary-filters.tsx": "filters in the address",
  "components/reports/weekly-controls.tsx": "filters in the address",
  "components/reports/summary-bar-chart.tsx": "a tooltip",
  "components/clients/client-toast.tsx": "focus tracking",
  "components/dates/typed-dates.tsx": "picks dates to show, saves nothing",
  "components/shell/top-bar-menus.tsx": "buttons",
  "components/ui/search-field.tsx": "a search",
  "components/ui/typed-confirm-dialog.tsx": "the typed name confirms, it is not saved",
};

describe("the editors that save on Save or on leaving (CLK-418)", () => {
  const src = join(__dirname, ".."); // jsdom gives import.meta.url no file scheme
  const source = (file: string) => readFileSync(join(src, file), "utf8");
  const SAVES = /<form\b|\bonSubmit\b|\bonBlur\s*=|type="submit"|\.key [!=]== "Enter"|>\s*Save\b[^<{]*<|["'`]Save\b/;
  const found = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx") && !f.endsWith(".test.tsx") && SAVES.test(source(f)));
  const listed = [...USES_THE_RULE, ...STILL_TO_DO, ...Object.keys(NOTHING_TO_OVERWRITE)];

  it("lists each of them, once", () => {
    expect([...found].sort()).toEqual([...listed].sort());
  });

  it("has the rule in the ones listed as using it, and only there", () => {
    expect(found.filter((f) => source(f).includes('from "@/lib/edited-fields"')).sort()).toEqual([...USES_THE_RULE].sort());
  });
});
