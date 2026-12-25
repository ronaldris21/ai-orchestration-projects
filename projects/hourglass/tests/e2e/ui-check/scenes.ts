// The awkward rows each screen must survive (CLK-311). The spec inserts them; tests/unit/ui-check.test.ts reads them.
import type { Page } from "@playwright/test";
import { type Dialog, shortestItemDialog } from "./run-scenes";
import type { Item } from "./ui-check";

/** `mayGroup` is written by hand: under 15 minutes, or one of many at once (not the longest of them). */
export type Row = { day: string; time: string; minutes: number; description: string; project?: string; mayGroup?: boolean };

export const projects: Record<string, [client: string, color: string]> = {
  "Website redesign": ["Acme Co", "#2563eb"],
  "Brand guidelines": ["Acme Co", "#db2777"],
  "Mobile app": ["Globex", "#16a34a"],
  "Quarterly report": ["Globex", "#ea580c"],
  "Customer onboarding and account migration for the northern region": ["Northern Logistics and Distribution Cooperative", "#7c3aed"],
};
const [web, brand, app, report, long] = Object.keys(projects);

const row = (day: string, time: string, minutes: number, description: string, project?: string): Row => ({ day, time, minutes, description, project, mayGroup: minutes < 15 });
const grouped = (r: Row): Row => ({ ...r, mayGroup: true });

// Fixed past weeks in UTC, so the clock doesn't matter.
const typical = [
  row("2026-03-09", "09:00", 90, "Wireframes for the pricing page", web),
  row("2026-03-09", "11:00", 45, "Client call", report),
  row("2026-03-09", "14:00", 120, "Brand guideline draft", brand),
  row("2026-03-10", "09:00", 120, "Homepage build", web),
  row("2026-03-10", "09:30", 60, "Review thread with design", brand),
  row("2026-03-10", "10:00", 90, "Pairing on checkout", app),
  row("2026-03-10", "14:00", 10, "Standup"),
  row("2026-03-11", "08:00", 240, "Quarterly data pass", report),
  row("2026-03-11", "13:00", 60, "Inbox and admin"),
  row("2026-03-12", "10:00", 75, "Onboarding icons", brand),
  row("2026-03-12", "23:00", 120, "Late deploy", web),
  row("2026-03-13", "10:00", 150, "Onboarding screens", app),
];
const packed = [
  row("2026-03-18", "07:30", 30, "Read mail"),
  row("2026-03-18", "08:00", 45, "Daily and follow-ups", web),
  row("2026-03-18", "08:45", 15, "Fix the footer link", web),
  row("2026-03-18", "09:00", 60, "Logo review", brand),
  row("2026-03-18", "10:00", 25, "Call with Acme", brand),
  row("2026-03-18", "10:25", 35, "Notes from the call", brand),
  row("2026-03-18", "11:00", 60, "Data cleanup", report),
  row("2026-03-18", "12:00", 20, "Deploy check", app),
  row("2026-03-18", "13:00", 90, "Push notification settings", app),
  row("2026-03-18", "14:30", 10, "Check-in"),
  row("2026-03-18", "14:45", 75, "Chart colors", report),
  row("2026-03-18", "16:00", 30, "Interview"),
  row("2026-03-18", "16:30", 60, "Photo selection", brand),
  row("2026-03-18", "18:00", 40, "Release notes", web),
];
const busy = [
  row("2026-03-16", "09:00", 60, "Weekly planning"),
  row("2026-03-16", "10:00", 60, "Sprint review with the client", web),
  row("2026-03-17", "09:00", 8, "Reply to Globex", report),
  row("2026-03-17", "09:08", 7, "File the invoice"),
  row("2026-03-17", "09:15", 5, "Reschedule the demo", app),
  row("2026-03-17", "13:00", 210, "Accessibility pass over the onboarding and account screens", app),
  ...packed,
  row("2026-03-19", "09:00", 180, "Incident: checkout is down", app),
  grouped(row("2026-03-19", "09:15", 120, "Customer messages about the incident")),
  grouped(row("2026-03-19", "09:30", 90, "Rollback and database check", report)),
  grouped(row("2026-03-19", "10:00", 60, "Status page updates", web)),
  grouped(row("2026-03-19", "10:15", 90, "Postmortem outline", brand)),
  row("2026-03-20", "10:00", 1, "Quick fix", web),
  row("2026-03-20", "11:00", 300, "Workshop", brand),
];
const shortBesideLong = [
  row("2026-03-23", "09:00", 5, "Short then long A"),
  row("2026-03-23", "09:05", 175, "Short then long B", web),
  row("2026-03-24", "09:00", 5, "Short then half hour A"),
  row("2026-03-24", "09:10", 30, "Short then half hour B", app),
  row("2026-03-25", "09:00", 180, "Long beside shorts", report),
  row("2026-03-25", "09:00", 5, "First short"),
  row("2026-03-25", "09:05", 5, "Second short", brand),
  row("2026-03-25", "09:10", 5, "Third short", app),
  row("2026-03-26", "09:00", 5, "Short with a gap A"),
  row("2026-03-26", "09:15", 45, "Short with a gap B", web),
];
// The longer one starts second: a calendar that keeps the lanes that fit hides the later one.
const twoLong = [row("2026-04-01", "09:50", 35, "Release notes draft", web), row("2026-04-01", "10:00", 75, "Icon set cleanup", brand)];

// My week sums entries into days and projects: a full week, more projects than the five it lists, one name too long for
// its column, and time with no project.
const myWeek = [
  row("2026-04-06", "09:00", 240, "Migration plan", long),
  row("2026-04-06", "14:00", 120, "Sitemap", web),
  row("2026-04-07", "08:00", 300, "Account import", long),
  row("2026-04-07", "14:00", 60, "Type scale", brand),
  row("2026-04-08", "09:00", 210, "Offline mode", app),
  row("2026-04-08", "14:00", 90, "Hiring call"),
  row("2026-04-09", "09:00", 240, "Checkout styles", web),
  row("2026-04-09", "14:00", 120, "Revenue tables", report),
  row("2026-04-10", "09:00", 180, "Cutover rehearsal", long),
  row("2026-04-10", "13:00", 150, "Expenses"),
  row("2026-04-11", "10:00", 150, "Release build", app),
  row("2026-04-12", "10:00", 60, "Figures check", report),
  row("2026-04-12", "12:00", 120, "Weekend fixes", web),
];

/** A screen that draws rows of its own, not one per entry: `attr` is on each of them, with the item's id as its value. */
export type OwnRows = { attr: string; items: (projectId: (name: string) => string) => Item[] };

const myWeekRows: OwnRows = {
  attr: "data-row-id",
  items: (projectId) => [
    ...[...new Set(myWeek.map((r) => r.day))].map((day) => ({ id: day, name: day })),
    // The five projects with most time, the most first; brand has the least and is not listed.
    ...[long, web, app, undefined, report].map((name) => (name ? { id: projectId(name), name } : { id: "none", name: "(No project)" })),
  ],
};

export const scenes: { name: string; path: string; rows: Row[]; own?: OwnRows }[] = [
  { name: "typical week", path: "/calendar?view=week&date=2026-03-11", rows: typical },
  { name: "busy week", path: "/calendar?view=week&date=2026-03-18", rows: busy },
  { name: "packed day", path: "/calendar?view=day&date=2026-03-18", rows: packed },
  { name: "short beside long", path: "/calendar?view=week&date=2026-03-25", rows: shortBesideLong },
  { name: "two long ones overlap", path: "/calendar?view=week&date=2026-04-01", rows: twoLong },
  { name: "my week", path: "/dashboard?week=2026-04-06", rows: myWeek, own: myWeekRows },
];

export const options = { itemAttr: "data-entry-id", groups: "[data-entry-group]", groupPanel: "[data-entry-group-panel]" };

/** What a scene opens. The first one also opens the add dialog: once per size is enough, and each opening costs time. */
export const dialogs = (scene: string, shortestFirst: Item[]): Dialog[] => [
  shortestItemDialog('[role="dialog"]', options.itemAttr, shortestFirst),
  ...(scene === scenes[0]!.name ? [{ name: "add dialog", root: '[role="dialog"]', open: (page: Page) => page.getByRole("button", { name: /^Add entry on / }).first().click() }] : []),
];

const later = "no awkward cases written yet, CLK-313";
export const exempt: Record<string, string> = {
  "/clients": later,
  "/profile": later,
  "/profile/export": "a CSV download, not a screen",
  "/projects": later,
  "/reports/detailed": later,
  "/reports/export": "a CSV download, not a screen",
  "/reports/summary": later,
  "/reports/weekly": later,
  "/settings": later,
  "/tags": later,
  "/team": later,
  "/timesheet": later,
  "/tracker": later,
  "/tracker/stop": "a POST route that stops the running timer, not a screen",
};
