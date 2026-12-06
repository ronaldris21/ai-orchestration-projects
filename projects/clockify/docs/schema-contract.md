# Schema contract (Sprint 1)

Lets builders work in parallel without waiting on each other. The owner ticket creates each table. Others import
from the owner's module and must not redefine it. A change to this contract needs a note here plus a message to
the orchestrator.

| Table / module | Owner | Key columns | Notes |
|---|---|---|---|
| `src/db/schema/` (folder) | CLK-1/CLK-3 | — | one file per owner (`app-meta.ts`, `auth.ts`, `workspaces.ts`, …); `index.ts` re-exports them all. Add your file plus one export line; `drizzle.config.ts` points at `index.ts` |
| `app_meta` | CLK-1 | key text pk, value text | migration flow proof |
| `user`, `session`, `account`, `verification` (better-auth) | CLK-3 | user.id **text** | better-auth's default names. Add `timezone text not null default 'UTC'` to user |
| `workspaces` | CLK-3 | id **uuid** pk default gen_random_uuid(), name, created_at | `src/db/schema/workspaces.ts` |
| `workspace_invites` | CLK-3 | — | invite links for the Team page |
| `session.active_workspace_id` | CLK-3 | uuid null | active-workspace switcher |
| `workspace_members` | CLK-3 | workspace_id uuid fk, user_id text fk, role enum(owner, admin, member) | unique (workspace_id, user_id) |
| `src/server/context.ts` | CLK-3 | `getContext(): Promise<{ user{id,name,email,timezone}, workspace{id,name}, role, sessionId }>` | redirects to /login with no session, to /welcome with no workspace. Tests: `createWorkspace(db, userId, name)` from `@/server/workspaces`. **The only way server code gets workspace and user** |
| `clients`, `projects` | CLK-5 | uuid pk, workspace_id uuid fk not null | `src/db/schema/clients-projects.ts` |
| `tags` | CLK-12 | uuid pk, workspace_id uuid fk not null, unique (workspace_id, lower(name)) | `src/db/schema/tags.ts` |
| `time_entries` | CLK-4 | uuid pk, workspace_id uuid, user_id text, description, started_at timestamptz, ended_at timestamptz null, duration_seconds int null | running timer = ended_at null; partial unique index on user_id where ended_at is null |
| `time_entry_tags`, project link | CLK-13 | — | — |
| `src/lib/time/*` | CLK-6 | pure functions, no DB | parse/format durations, group by day in a tz, week ranges, presets |

Migrations: each ticket generates its own migration with `pnpm db:generate`. If two branches generate the same
migration number, the one merged second regenerates its migration on top of `dev` with `pnpm db:rebase-migration`.
`pnpm pipeline ci` fails (stage `migrations`) until it has, and it also fails on an edited or deleted deployed migration.

## Next wave: columns, modules and UI ownership (added by the PM, 2026-12-05)

These extend the table above for the tickets that start after CLK-3. They don't change any existing row.

| Table / module | Owner | Notes |
|---|---|---|
| `time_entries` extra columns | CLK-4 | `billable bool not null default false`, `created_by text` FK → `user.id`, `created_at`, `updated_at`; check `ended_at > started_at` |
| `src/db/schema/time-entries.ts`, `src/server/time-entries.ts` | CLK-4 | CLK-13 later extends both: adds `project_id` and the tag functions |
| `src/server/clients.ts`, `src/server/projects.ts` | CLK-5 | members can list; only owners and admins write |
| `src/server/tags.ts`, `src/app/(app)/tags/**` | CLK-12 | |
| `time_entries.project_id` uuid null FK → `projects.id`, `src/db/schema/time-entry-tags.ts` (`time_entry_id`, `tag_id`, `workspace_id`) | CLK-13 | expand-only migration |
| `src/app/(app)/tracker/page.tsx`, `tracker/actions.ts`, `src/components/tracker/timer-bar.tsx` | CLK-7 | CLK-8 adds one `<EntryList />` line to `page.tsx` |
| `src/components/tracker/entry-list.tsx`, `entry-row.tsx` | CLK-8 | CLK-9 and CLK-14 extend `entry-row.tsx` later, one at a time |
| `src/db/seed/**`, `db:seed`, `personas:init` | CLK-17 | users created through better-auth's `user` + `account` (credential) |
| `src/db/seed/customers.ts`, `db:seed:customers`, the pipeline seed step | CLK-18 | insert-if-missing only; never updates or deletes |
| `user.week_start`, `date_format`, `time_format`, `duration_format` | CLK-19 | expand on better-auth's `user`, next to CLK-3's `timezone` |
| `src/server/reports.ts`, `src/app/(app)/reports/**` | CLK-15 | every later report ticket extends these |
