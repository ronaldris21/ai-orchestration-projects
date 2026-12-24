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
type Row = [0 | -1, number, string, number, string, Project];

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
  const rows = ENTRIES.map(([week, day, time, minutes, description, project]) => {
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
  return { vars: { monday, busyDay: addDays(monday, 1) } as Record<string, string>, entries, running };
}
