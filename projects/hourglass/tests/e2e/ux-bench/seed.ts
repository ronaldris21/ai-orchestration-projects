// Hourglass's bench workspace: one signed-up owner in UTC, 2 clients, 4 projects, 21 entries over this week and last
// (three of them overlapping, one of 10 minutes, one of 4 hours, one across midnight) and a running timer. The layout is
// fixed by weekday and hour; only the dates follow the server's clock, which "today" and "Last week" depend on.
// No seeded past entry falls on Saturday or Sunday, so there is always a free slot to create in.
import type { Page } from "@playwright/test";
import type postgres from "postgres";
import { addDays, localDate, startOfWeekDate } from "../../../src/lib/time";
import { signUp } from "../helpers";

const EMAIL = "bench@ux.example.test";

const CATALOG = {
  "Acme Co": [["Website redesign", "#2563eb"], ["Brand guidelines", "#db2777"]],
  Globex: [["Mobile app", "#16a34a"], ["Quarterly report", "#ea580c"]],
} as const;

type Project = "Website redesign" | "Brand guidelines" | "Mobile app" | "Quarterly report" | null;
/** [weeks from this one, day from Monday, start, minutes, description, project] */
type Row = [0 | -1 | -2 | -3, number, string, number, string, Project];

const ENTRIES: Row[] = [
  [0, 0, "09:00", 90, "Wireframes for the pricing page", "Website redesign"],
  [0, 0, "11:00", 45, "Client call", "Quarterly report"],
  [0, 0, "14:00", 120, "Brand guideline draft", "Brand guidelines"],
  [0, 1, "09:00", 120, "Homepage build", "Website redesign"],
  [0, 1, "09:30", 60, "Review thread with design", "Brand guidelines"],
  [0, 1, "10:00", 90, "Pairing on checkout", "Mobile app"],
  [0, 1, "14:00", 10, "Standup", null],
  [0, 2, "08:00", 240, "Quarterly data pass", "Quarterly report"],
  [0, 2, "13:00", 60, "Inbox and admin", null],
  [0, 3, "10:00", 75, "Icon set cleanup", "Brand guidelines"],
  [0, 3, "23:00", 120, "Late deploy", "Website redesign"],
  [0, 4, "10:00", 150, "Onboarding screens", "Mobile app"],
  [-1, 0, "09:00", 180, "Sitemap and navigation", "Website redesign"],
  [-1, 0, "14:00", 60, "Kickoff notes", "Quarterly report"],
  [-1, 1, "10:00", 90, "Logo variations", "Brand guidelines"],
  [-1, 1, "13:30", 45, "Budget call", "Quarterly report"],
  [-1, 2, "09:00", 210, "Prototype build", "Mobile app"],
  [-1, 3, "11:00", 30, "Planning", null],
  [-1, 3, "13:00", 120, "Copy edits", "Website redesign"],
  [-1, 4, "09:00", 100, "Usability notes", "Mobile app"],
  [-1, 4, "15:00", 40, "Invoicing", null],
];

/**
 * Held-out scenes for judging: the variants were built without seeing them. Two weeks back has a packed Wednesday and
 * a cluster of five overlapping entries on Thursday; five weeks back is empty.
 */
const HELD_OUT: [day: number, start: string, minutes: number, description: string, project: Project][] = [
  [0, "09:00", 60, "Weekly planning", null],
  [0, "10:00", 60, "Sprint review with the client", "Website redesign"],
  [1, "09:00", 8, "Reply to Globex", "Quarterly report"],
  [1, "09:08", 7, "File the invoice", null],
  [1, "09:15", 5, "Reschedule the demo", "Mobile app"],
  [1, "13:00", 210, "Accessibility pass over the onboarding and account screens", "Mobile app"],
  [2, "07:30", 30, "Read mail", null],
  [2, "08:00", 45, "Daily and follow-ups", "Website redesign"],
  [2, "08:45", 15, "Fix the footer link", "Website redesign"],
  [2, "09:00", 60, "Logo review", "Brand guidelines"],
  [2, "10:00", 25, "Call with Acme", "Brand guidelines"],
  [2, "10:25", 35, "Notes from the call", "Brand guidelines"],
  [2, "11:00", 60, "Data cleanup", "Quarterly report"],
  [2, "12:00", 20, "Deploy check", "Mobile app"],
  [2, "13:00", 90, "Push notification settings", "Mobile app"],
  [2, "14:30", 10, "Check-in", null],
  [2, "14:45", 75, "Chart colors", "Quarterly report"],
  [2, "16:00", 30, "Interview", null],
  [2, "16:30", 60, "Photo selection", "Brand guidelines"],
  [2, "18:00", 40, "Release notes", "Website redesign"],
  [3, "09:00", 180, "Incident: checkout is down", "Mobile app"],
  [3, "09:15", 120, "Customer messages about the incident", null],
  [3, "09:30", 90, "Rollback and database check", "Quarterly report"],
  [3, "10:00", 60, "Status page updates", "Website redesign"],
  [3, "10:15", 90, "Postmortem outline", "Brand guidelines"],
  [4, "10:00", 1, "Quick fix", "Website redesign"],
  [4, "11:00", 300, "Workshop", "Brand guidelines"],
];
/** Very short entries beside others: the cases the code reviews named. A check on the reviews, never shown to the judges. */
const SHORT: [day: number, start: string, minutes: number, description: string, project: Project][] = [
  [0, "09:00", 5, "Short then long A", null],
  [0, "09:05", 175, "Short then long B", "Website redesign"],
  [1, "09:00", 5, "Short then half hour A", null],
  [1, "09:10", 30, "Short then half hour B", "Mobile app"],
  [2, "09:00", 180, "Long beside shorts", "Quarterly report"],
  [2, "09:00", 5, "First short", null],
  [2, "09:05", 5, "Second short", "Brand guidelines"],
  [2, "09:10", 5, "Third short", "Mobile app"],
  [3, "09:00", 5, "Short with a gap A", null],
  [3, "09:15", 45, "Short with a gap B", "Website redesign"],
];
const SHORT_WEEK = -3 as const;
const HELD_OUT_WEEK = -2 as const;
const EMPTY_WEEK = -5;

const RUNNING_MINUTES = 35;
const RUNNING = "Polishing the release notes";

async function insertCatalog(db: postgres.Sql, workspaceId: string): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  for (const [client, projects] of Object.entries(CATALOG)) {
    const [c] = await db<{ id: string }[]>`insert into clients (workspace_id, name) values (${workspaceId}, ${client}) returning id`;
    for (const [name, color] of projects) {
      const [p] = await db<{ id: string }[]>`insert into projects (workspace_id, client_id, name, color) values (${workspaceId}, ${c!.id}, ${name}, ${color}) returning id`;
      ids.set(name, p!.id);
    }
  }
  return ids;
}

export type Seeded = Awaited<ReturnType<typeof seed>>;

/** Signs the owner up through `page` (its context keeps the session) and fills the workspace. */
export async function seed(page: Page, db: postgres.Sql) {
  await signUp(page, { name: "Bench Owner", email: EMAIL, workspace: "UX Bench" });
  const [me] = await db<{ user_id: string; workspace_id: string }[]>`
    select m.user_id, m.workspace_id from workspace_members m join "user" u on u.id = m.user_id where u.email = ${EMAIL}`;
  const { user_id, workspace_id } = me!;
  await db`update "user" set timezone = 'UTC' where id = ${user_id}`;
  const projects = await insertCatalog(db, workspace_id);

  const monday = startOfWeekDate(localDate(new Date(), "UTC"), 1);
  const all: Row[] = [...ENTRIES, ...HELD_OUT.map(([day, ...rest]): Row => [HELD_OUT_WEEK, day, ...rest]), ...SHORT.map(([day, ...rest]): Row => [SHORT_WEEK, day, ...rest])];
  const rows = all.map(([week, day, time, minutes, description, project]) => {
    const start = new Date(`${addDays(monday, week * 7 + day)}T${time}:00Z`);
    const project_id = project ? projects.get(project)! : null;
    return { workspace_id, user_id, description, project_id, started_at: start, ended_at: new Date(start.getTime() + minutes * 60_000), duration_seconds: minutes * 60 };
  });
  await db`insert into time_entries ${db(rows)}`;
  const started = new Date(Math.floor(Date.now() / 1000 - RUNNING_MINUTES * 60) * 1000);
  await db`insert into time_entries (workspace_id, user_id, description, project_id, started_at)
    values (${workspace_id}, ${user_id}, ${RUNNING}, ${projects.get("Website redesign")!}, ${started})`;
  const minuteOfDay = (at: Date) => at.getUTCHours() * 60 + at.getUTCMinutes() + at.getUTCSeconds() / 60;
  const entries = rows.map((r) => ({ label: r.description, start: minuteOfDay(r.started_at), minutes: r.duration_seconds / 60 }));
  const running = { label: RUNNING, start: minuteOfDay(started), since: started };
  return { vars: { monday, busyDay: addDays(monday, 1), heldMonday: addDays(monday, HELD_OUT_WEEK * 7), denseDay: addDays(monday, HELD_OUT_WEEK * 7 + 2), shortMonday: addDays(monday, SHORT_WEEK * 7), emptyMonday: addDays(monday, EMPTY_WEEK * 7) } as Record<string, string>, entries, running };
}
