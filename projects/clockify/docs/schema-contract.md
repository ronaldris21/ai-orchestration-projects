# Schema contract (Sprint 1)

Lets builders work in parallel without waiting on each other. The owner ticket creates each table. Others import
from the owner's module and must not redefine it. A change to this contract needs a note here plus a message to
the orchestrator.

| Table / module | Owner | Key columns | Notes |
|---|---|---|---|
| `src/db/schema/index.ts` | CLK-1 | — | re-exports every schema file |
| `app_meta` | CLK-1 | key text pk, value text | migration flow proof |
| `user`, `session`, `account`, `verification` (better-auth) | CLK-3 | user.id **text** | better-auth's default names. Add `timezone text not null default 'UTC'` to user |
| `workspaces` | CLK-3 | id **uuid** pk default gen_random_uuid(), name, created_at | `src/db/schema/workspaces.ts` |
| `workspace_members` | CLK-3 | workspace_id uuid fk, user_id text fk, role enum(owner, admin, member) | unique (workspace_id, user_id) |
| `src/server/context.ts` | CLK-3 | `getContext(): Promise<{ user, workspace, role }>` | throws/redirects when there is no session. **The only way server code gets workspace and user** |
| `clients`, `projects` | CLK-5 | uuid pk, workspace_id uuid fk not null | `src/db/schema/clients-projects.ts` |
| `tags` | CLK-12 | uuid pk, workspace_id uuid fk not null, unique (workspace_id, lower(name)) | `src/db/schema/tags.ts` |
| `time_entries` | CLK-4 | uuid pk, workspace_id uuid, user_id text, description, started_at timestamptz, ended_at timestamptz null, duration_seconds int null | running timer = ended_at null; partial unique index on user_id where ended_at is null |
| `time_entry_tags`, project link | CLK-13 | — | — |
| `src/lib/time/*` | CLK-6 | pure functions, no DB | parse/format durations, group by day in a tz, week ranges, presets |

Migrations: each ticket generates its own migration with `pnpm db:generate`. If two branches generate the same
migration number, the one merged second regenerates its migration after rebasing on `main` before QA.
