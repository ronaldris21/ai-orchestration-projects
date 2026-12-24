// What `pnpm ux-bench` measures in this product: the screens, the controls it drives and the data it starts from.
// flows.ts also assumes a calendar, so another product swaps this file, seed.ts and flows.ts.
//
// Selectors are the contract every UI variant keeps (CLK-242): roles and accessible names, plus a few data-ux marks on
// things where that is not enough. A control that is not there makes its screen or flow "unavailable".
import { seed } from "./seed";

export type Role = "button" | "link" | "radio" | "tab" | "option" | "gridcell" | "textbox";
export type Control = { roles: Role[]; name?: string | RegExp; css?: string };
export type Before = "openPicker" | "zoomIn" | "zoomOut";
/**
 * `{name}` in a path is filled from what `seed` returns. `calendar` screens count in the axe and page KPIs; `blocks`
 * screens check each entry block against its entry's start and duration.
 */
export type Screen = { id: string; path: string; before?: Before; calendar?: "week" | "day"; blocks?: true };

const WEEK = "/calendar?view=week&date={monday}";

export const config = {
  seed,
  timezone: "UTC",
  viewports: { desktop: { width: 1440, height: 900 }, mobile: { width: 375, height: 812 } },
  themes: ["light", "dark"] as const,
  calendarPath: WEEK,
  /** The height a short entry may be drawn at without failing block fidelity. */
  minBlockPx: 24,
  /** The route whose first-load JavaScript is reported. */
  calendarRoute: "/calendar",
  screens: [
    { id: "calendar-week", path: WEEK, calendar: "week", blocks: true },
    { id: "calendar-day", path: "/calendar?view=day&date={busyDay}", calendar: "day", blocks: true },
    { id: "picker-open", path: WEEK, before: "openPicker" },
    { id: "zoom-max", path: WEEK, before: "zoomIn", blocks: true },
    { id: "zoom-min", path: WEEK, before: "zoomOut", blocks: true },
    { id: "held-week", path: "/calendar?view=week&date={heldMonday}", blocks: true },
    { id: "held-dense-day", path: "/calendar?view=day&date={denseDay}", blocks: true },
    { id: "check-short-week", path: "/calendar?view=week&date={shortMonday}", blocks: true },
    { id: "held-empty-week", path: "/calendar?view=week&date={emptyMonday}" },
  ] satisfies Screen[] as Screen[],
  controls: {
    week: { roles: ["radio", "tab", "button", "link"], name: "Week" },
    day: { roles: ["radio", "tab", "button", "link"], name: "Day" },
    dateTrigger: { roles: ["button"], name: /date range|select dates|^(today|this week|last week|.+–.+)$/i, css: '[data-ux="date-trigger"]' },
    lastWeek: { roles: ["option", "button"], name: "Last week" },
    previous: { roles: ["button", "link"], name: /previous/i },
    next: { roles: ["button", "link"], name: /next/i },
    zoomIn: { roles: ["button"], name: /zoom in/i },
    zoomOut: { roles: ["button"], name: /zoom out/i },
    description: { roles: ["textbox"], name: /description|what/i },
    save: { roles: ["button"], name: /^(save|add|create)/i },
  } satisfies Record<string, Control>,
  marks: {
    grid: '[data-ux="time-grid"]',
    entry: '[data-ux="entry-block"]',
    dayHeader: '[data-ux="day-header"]',
    toolbar: '[data-ux="toolbar"], [role="toolbar"]',
  },
};

export type Config = typeof config;
export type ControlName = keyof Config["controls"];
