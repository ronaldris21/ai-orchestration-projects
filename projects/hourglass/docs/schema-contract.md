# Schema contract (Sprint 1)

Lets builders work in parallel without waiting on each other. The owner ticket creates each table. Others import
from the owner's module and must not redefine it. A change to this contract needs a note here plus a message to
the orchestrator.

| Table / module | Owner | Key columns | Notes |
|---|---|---|---|
| `src/db/schema/` (folder) | CLK-1/CLK-3 | — | one file per owner (`app-meta.ts`, `auth.ts`, `workspaces.ts`, …); `index.ts` re-exports them all. Add your file plus one export line; `drizzle.config.ts` points at `index.ts` |
| `app_meta` | CLK-1 | key text pk, value text | migration flow proof |
| `user`, `session`, `account`, `verification` (better-auth) | CLK-3 | user.id **text** | better-auth's default names. Add `timezone text not null default 'UTC'` to user |
| `user.deleted_at` | CLK-447 | timestamptz null | null: a normal person. Set: they deleted their account. The row stays, emptied, because a team's entries point to it, and nobody can log in to it. Code that writes for a person calls `holdAccount` (`src/server/workspaces.ts`) in its transaction; code that sends to one checks the column. A new column that points to a person, or a new one on `user`, is decided in `tests/integration/account-deletion.test.ts` |
| `workspaces` | CLK-3 | id **uuid** pk default gen_random_uuid(), name, created_at | `src/db/schema/workspaces.ts` |
| `workspaces.purge_at` | CLK-444 | timestamptz null | null: a normal workspace. Set, 14 days ahead by `deleteWorkspace` (CLK-445) or a minute ahead by the deletion of its only member's account (CLK-447); taken away by `restoreWorkspace` while it is ahead (CLK-446). While it is set the workspace is deleted: hidden at once, its rows removed once the date has passed. A query that turns a membership or an invite into access uses `liveWorkspace()`. A new table with a `workspace_id` goes in `PURGE_ORDER` or `LEFT_TO_CASCADE` in `src/server/workspace-purge.ts` (`docs/security.md`, "Deleting a workspace") |
| `workspace_invites` | CLK-3 | — | invite links for the Team page. "Pending" and "valid" are defined in `docs/security.md`, "Invites" (CLK-357). Only `src/server/invites.ts` reads or writes the table, apart from the pending count in `countTeam` (`src/server/members.ts`). The workspace purge and the account deletion delete from it |
| `session.active_workspace_id` | CLK-3 | uuid null | active-workspace switcher |
| `workspace_members` | CLK-3 | workspace_id uuid fk, user_id text fk, role enum(owner, admin, member) | unique (workspace_id, user_id) |
| `src/server/context.ts` | CLK-3 | `getContext(): Promise<{ user{id,name,email,timezone}, workspace{id,name}, role, sessionId }>` | redirects to /login with no session, to /welcome with no workspace. Tests: `createWorkspace(db, userId, name)` from `@/server/workspaces`. **The only way server code gets workspace and user** |
| `clients`, `projects` | CLK-5 | uuid pk, workspace_id uuid fk not null | `src/db/schema/clients-projects.ts` |
| `tags` | CLK-12 | uuid pk, workspace_id uuid fk not null, unique (workspace_id, lower(name)) | `src/db/schema/tags.ts` |
| `time_entries` | CLK-4 | uuid pk, workspace_id uuid, user_id text, description, started_at timestamptz, ended_at timestamptz null, duration_seconds int null | running timer = ended_at null; partial unique index on user_id where ended_at is null |
| `time_entry_tags`, project link | CLK-13 | `time_entries.project_id` uuid null FK → `projects.id` ON DELETE RESTRICT; `time_entry_tags` (`time_entry_id` FK cascade, `tag_id`, `workspace_id` FK cascade), PK (`time_entry_id`, `tag_id`), composite FK (`workspace_id`, `tag_id`) → `tags` (`workspace_id`, `id`) RESTRICT | `src/db/schema/time-entry-tags.ts`; indexes `time_entries_workspace_project_started_idx` (workspace_id, project_id, started_at) INCLUDE (user_id, duration_seconds, billable) and `time_entry_tags_tag_entry_idx` (tag_id, time_entry_id). A RESTRICT refusal is SQLSTATE 23001, not 23503. The database also holds the workspace on both links (CLK-135): `time_entries_project_fk` (`workspace_id`, `project_id`) → `projects` (`workspace_id`, `id`) RESTRICT and `time_entry_tags_entry_fk` (`workspace_id`, `time_entry_id`) → `time_entries` (`workspace_id`, `id`) CASCADE, on the unique indexes `projects_workspace_id_id_key` and `time_entries_workspace_id_id_key`. The server still checks first, for a clean answer. The two one-column keys stay until a contract migration, so a project that is gone can be reported under either name (`PROJECT_FKS` in `src/server/entry-refs.ts`) |
| `billable_rates`, `workspaces.currency` | CLK-24 | bigint pk, workspace_id uuid fk, project_id or user_id or neither (the workspace), currency, rate_minor int null, effective_from timestamptz, replaced_at null while in force | rules under "Money" below. Only `rates.ts`, `entry-amounts.ts` (both in `src/server/`) and the seed writer touch the table |
| `workspace_currency_changes` | CLK-328 | bigint pk, workspace_id uuid fk cascade, from_currency, to_currency, changed_by text fk null on delete, changed_at timestamptz | `src/db/schema/currency-changes.ts`; index (workspace_id, changed_at). One row per change, written in the same transaction. Only `src/server/rates.ts` touches it |
| `billing_checkouts`, `billing_subscriptions`, `billing_events`, sequence `billing_sync_seq` | CLK-456 | checkouts: uuid pk (the reference a provider gives back), workspace_id uuid fk cascade. Subscriptions: pk (provider, external_id), workspace_id uuid **null** fk **set null**, status enum, `synced_seq` bigint. Events: pk (provider, event_id), no workspace | `src/db/schema/billing.ts`. Only `src/server/billing/` names them; everybody else asks `src/server/plan.ts`. A subscription outlives its workspace, because somebody is charged until the provider has stopped. No column for a card, an address, a name or an event's content: a test lists every column (`docs/security.md`, "Billing") |
| `billing_open_checkouts` | CLK-458 | workspace_id uuid **pk** fk cascade, checkout_id uuid unique fk → `billing_checkouts.id` **no action** | `src/db/schema/billing.ts`. The one checkout of a workspace that can still be paid. Closing it deletes this row, never the checkout's. An open checkout can't be removed, and the app's role can't UPDATE a row |
| `billing_fake_records` | CLK-458 | id text pk, kind (`checkout`, `subscription`), data jsonb, created_at. No workspace | `src/db/schema/billing-fake.ts`. The test provider's own records, read and written by `src/server/billing/providers/fake.ts` only. Always empty in production, so it is exempt from `workspace_id` |
| `src/lib/time/*` | CLK-6 | pure functions, no DB | parse/format durations, group by day in a tz, week ranges, presets |

Migrations: each ticket generates its own migration with `pnpm db:generate`. If two branches generate the same
migration number, the one merged second regenerates its migration on top of `dev` with `pnpm db:rebase-migration`.
`pnpm pipeline ci` fails (stage `migrations`) until it has, and it also fails on an edited or deleted deployed migration.

### Expand → migrate → contract (CLK-52)
Production keeps running the previous app between its migration and the container swap, so every migration that is
not yet on `origin/main` must work with **both** apps. `pnpm migrations` parses each one with Postgres's own grammar
and judges every statement:

| kind | examples | allowed |
|---|---|---|
| expand | CREATE TABLE / TYPE / SEQUENCE, CREATE INDEX on a table created in the same migration, COMMENT, `ALTER TYPE … ADD VALUE`, `ADD COLUMN` (nullable, or NOT NULL with a DEFAULT), `ADD CONSTRAINT … NOT VALID`, a constraint or FK on a table or column created in the same migration, SET DEFAULT, DROP NOT NULL, VALIDATE CONSTRAINT, plain INSERT | always |
| contract | any DROP, any RENAME (incl. `RENAME VALUE`, `RENAME CONSTRAINT`), SET SCHEMA, `ALTER COLUMN … TYPE`, `SET NOT NULL`, `ADD COLUMN … NOT NULL` without a DEFAULT, DROP DEFAULT, constraints validated on existing rows, every other statement not listed | only in a migration headed `-- contract: CLK-NN expands-in: <tag on origin/main>` |
| backfill | `UPDATE … WHERE …`, `INSERT … ON CONFLICT DO UPDATE` | only in a migration of its own headed `-- backfill: CLK-NN` |
| concurrently | `CREATE [UNIQUE] INDEX CONCURRENTLY IF NOT EXISTS "<name>" ON …`; UNIQUE only when its key columns include every primary-key column as bare columns (no expression, COLLATE or opclass), the PK is not deferrable, the table is in `public`, and the index is not partial (CLK-132) | only alone in a migration headed `-- concurrently: CLK-NN` (CLK-70) |
| blocking | a plain `CREATE INDEX` on a table that already exists: it blocks every write while it builds | never; write it as the concurrently kind |
| never | TRUNCATE, DELETE, MERGE, UPDATE without WHERE, DO, CREATE FUNCTION/PROCEDURE, CALL, PREPARE/EXECUTE, SELECT, COPY, data-modifying CTEs | never, header or not: the check can't see into them, or they lose data |

How to add an index to an existing table (CLK-70): declare it in `src/db/schema/index.ts` with `.concurrently()`, run
`pnpm db:generate --name <slug>`, then edit the generated file by hand: put `-- concurrently: CLK-NN` first, make the
statement `CREATE [UNIQUE] INDEX CONCURRENTLY IF NOT EXISTS "<name>" ON …` (add `INCLUDE` there if needed), and leave nothing else
in the file. The migrator runs it outside a transaction, with a 60 s `lock_timeout` (writers are never blocked while it
waits), drops an INVALID index left by an earlier failed build, rebuilds, checks the index is valid, on the right
table, and exactly the index the statement builds (CLK-175: a same-named leftover that differs is refused), then records the
migration. "Exactly" is judged by building the migration's own statement on an empty temporary copy of the table
(`CREATE TEMP TABLE … (LIKE …)`, dropped at commit) and comparing `pg_index`: key columns and order, INCLUDE, sort order,
collation, operator class, access method, expressions, WHERE, uniqueness, NULLS NOT DISTINCT and the constraint kind (primary
key, exclusion, deferrable). The migrator role needs the `TEMP` privilege
on the database (PUBLIC has it unless revoked). `IF NOT EXISTS` is required so a retry after a crash finds the finished build. An index
on a table created by an earlier pending migration is flagged `blocking` (the check looks at one file at a time): write
it as the concurrently kind too, which is safe on an empty table. `DROP INDEX CONCURRENTLY` is not supported yet.

A UNIQUE concurrent index (CLK-132, e.g. `(workspace_id, id)` as the target of a composite FK) can't fail on existing
rows or reject a write the primary key accepts, because rows that differ on the PK differ on any superset of it. The
checker reads the PK from the migration's drizzle snapshot; the migrator re-reads it from `pg_index` before any DDL and
checks the index it finds by name is unique and still covers the PK. A UNIQUE index that leaves a PK column out, wraps it
in an expression, `COLLATE` or opclass, or sits on a table with no (or a deferrable) PK, is refused.

How to ship a breaking change: (1) **expand**: add the new shape and write both shapes from the app; deploy.
(2) **migrate**: a `-- backfill:` migration copies old rows into the new shape; it must be idempotent (WHERE only the
rows still missing it), because the deploy rehearsal re-runs it on the copy of production and fails if any row
changes. Deletions are not backfills: DELETE is refused, since the rehearsal's data-loss check would block it anyway.
(3) **contract**: once no code reads the old shape, on this branch **and on `origin/main`** (the app running during
the deploy), drop it in a migration headed `-- contract: CLK-NN expands-in: <the expand migration's tag>`. The
`expands-in` tag must be deployed, but any deployed tag passes: the real guard is the `src/` check, a whole-word
`git grep` of every dropped or renamed name. Short names (`name`, `id`) may refuse falsely; that errs on the safe side.

**DROP COLUMN (CLK-360).** A common column name is often also another table's column, so a dropped column gets a
second look. When the word check refuses a `DROP COLUMN` of `t.c`, it still passes if, **on this branch and on
`origin/main`**, the latest drizzle snapshot lists table `t` without column `c`, and no file under `src/` holds both the
word `t` and the word `c`, in any letter case. A schema file that declares two tables counts, so a column its neighbour
there declares still refuses. It also refuses when a snapshot is missing or unreadable or doesn't list the table, and
when a name is not a plain word (a letter or `_` first, then letters, digits and `_`). It is only for a table's column:
`CASCADE`, constraints and every other drop or rename are judged by the name alone.

So the schema must stop declaring the column in an earlier release. The column must by then be nullable or have a
default, or inserts that no longer name it fail. Remove it from `src/db/schema`, delete the `DROP COLUMN` statement
that `pnpm db:generate` then writes (keep the migration and its snapshot), and drop the column later in a `--custom`
migration. The check can't see raw SQL that names the table only through its Drizzle object
(`` sql`select c from ${t}` ``): whoever reviews the contract migration greps for that.

`NOT VALID` only skips checking the rows that already exist: new writes, including the old app's, are checked
from the moment the migration runs. It makes a constraint cheap to add, not safe for the old app; the rehearsal's
write smoke is the guard for that. Adding an FK to an existing column is two steps, because Drizzle's plain
`ADD CONSTRAINT … FOREIGN KEY` is now refused: `ADD CONSTRAINT … NOT VALID` (expand), then `VALIDATE CONSTRAINT` in a
later migration once old rows are clean. An FK on a column added in the same migration is allowed as is.
CLK-135 is the worked example (0020 to 0023): one unique index per file, both keys `NOT VALID`, then the validation in a file
of its own. A row that breaks the rule makes `VALIDATE` fail and roll back, on the rehearsal copy first. No migration repairs
such a row by itself: find out which code wrote it, then decide.

Last line of defence, at deploy time: the rehearsal starts the image production runs now on the migrated copy and runs
that commit's smoke suite, including `tests/smoke/rehearsal-writes.spec.ts` (sign up, run a timer, read it back),
which writes only on the copy. A migration that is expand-shaped but still breaks old writes (for example a
`CHECK … NOT VALID` the old inserts violate) fails there, before production is touched.

## Money (CLK-24)
- **Lookup.** An entry's rate is decided by the entry's own start: the latest `effective_from` not after it, among rows in force (`replaced_at is null`) in the workspace's current currency. The project's rate wins, then the person's, then the workspace's; a null `rate_minor` falls through to the next. Entries are never stamped, and nothing is computed from "the current rate". An entry that crosses a rate change is billed whole at the rate of its start.
- **History.** A rate's value, start, currency and author are never edited. A correction, move or removal marks the row replaced (`replaced_at`, `replaced_by`) and keeps it, and touches no other rate.
- **Rounding.** Rates and amounts are integers in the currency's minor unit, with the decimals pinned in `src/lib/money`. An amount is rounded half-up once per entry, in SQL only: `(duration_seconds::bigint * rate_minor + 1800) / 3600`. Totals are sums of those integers.
- **Sums (CLK-25).** A query that sums many entries joins each scope's rates in force as one row (`rateJoins`), which gives the same rate as the lookup for one entry and is much faster over a year. Beside each amount travels the billable time that has no rate (`unpricedSeconds`), so a total that is too low says so. A sum above `Number.MAX_SAFE_INTEGER` is an error, never a rounded number. Only `src/server/reports.ts` imports `entry-amounts.ts`.
- **Currency.** One per workspace, changed by owners and admins at any time. A change converts and edits nothing: only rates in the current currency apply, to past time too. The change is recorded in `workspace_currency_changes`.
- **Visibility.** Only owners and admins read or change rates or see the currency, for every project and person, themselves included. Never select whole `workspaces` rows for a member. The expressions in `src/server/entry-amounts.ts` check no role: a query takes their currency from `readCurrency` and leaves them out when it is null.
- **Scope.** The database does not tie a rate's project or person to its workspace, so `rates.ts` checks it in the write's transaction. An archived project's rates can still be changed, because its past time is still billed. The rates of a person who left stay and keep pricing their time, and can't be changed until they are a member again.
- **When an amount changes.** An entry moved to another project, or given another start, takes the rate its new project and start give, so a past amount can change. An entry that is not billable is worth 0; switched back on it is worth what it was. A running billable entry has no amount yet; a running one that is not billable is worth 0.
- **Access to the table.** Only `src/server/rates.ts`, `src/server/entry-amounts.ts` and the seed writer touch `billable_rates`.
- **Locks and roles (CLK-352).** A settings change locks the workspace row, then the caller's membership row (and the person's, for a person's rate) `for share` in one statement ordered by `user_id`, then the project, and judges the role found on the locked row. Anything else that locks several membership rows uses `lockMembers`. Where invites are involved (accepting, keeping, removing), membership rows are locked first, then invite rows in `id` order (CLK-357). Deleting a workspace (CLK-445) locks the workspace row `for no key update`, then the caller's membership row, then its running entries; restoring it (CLK-446) locks the first two in the same order. The workspace purge (CLK-444) locks the workspace row `for no key update` in every batch, before it deletes any of its rows. Deleting an account (CLK-447, `src/server/account-deletion.ts`) takes, each in id order: the person's timer lock, the workspaces they own `for no key update`, their own membership rows, the invites to their address, their running entry, and last their `user` row `for update`. So no transaction may hold a `user` row, a foreign-key check on it included, while it waits for one of the earlier ones that the deletion can hold. `holdAccount` (`for key share`) is safe after the timer lock, and after membership and invite rows. Code that locks a workspace `for update`, or deletes one, outside the purge makes `applyMemberChange` and `acceptInvite` lock the workspace `for key share` first if they insert a row that references it (the purge gives up after 500 ms instead).

## Next wave: columns, modules and UI ownership (added by the PM, 2026-12-05)

These extend the table above for the tickets that start after CLK-3. They don't change any existing row.

| Table / module | Owner | Notes |
|---|---|---|
| `time_entries` extra columns | CLK-4 | `billable bool not null default false`, `created_by text` FK → `user.id`, `created_at`, `updated_at`; check `ended_at > started_at` |
| `src/db/schema/time-entries.ts`, `src/server/time-entries.ts` | CLK-4 | CLK-13 extended both: `project_id`, tag links, `src/server/entry-refs.ts` (workspace and archive checks, one-statement reads) |
| `src/server/clients.ts`, `src/server/projects.ts` | CLK-5 | members can list; only owners and admins write |
| `src/server/tags.ts`, `src/app/(app)/tags/**` | CLK-12 | |
| `time_entries.project_id` uuid null FK → `projects.id`, `src/db/schema/time-entry-tags.ts` (`time_entry_id`, `tag_id`, `workspace_id`) | CLK-13 | expand-only migration |
| `login_attempts`, `src/db/schema/login-attempts.ts` | CLK-47 | platform, no FK; key = base64url sha256 of `acct`, a NUL byte and the trimmed lowercase email (43 characters); rows deleted by the limiter's sweep only after their window ends; expand-only migration |
| `email_outbox`, `src/db/schema/email-outbox.ts` | CLK-452 | platform, no FK. `sealed` is the encrypted message and is null once the row is settled (a CHECK refuses anything else); `recipient_key` is an HMAC of the address, for the limits. Only `src/server/email/outbox.ts` names the table. Settled rows are deleted after 30 days; expand-only migration |
| `src/app/(app)/tracker/page.tsx`, `tracker/actions.ts`, `src/components/tracker/timer-bar.tsx` | CLK-7 | CLK-8 adds one `<EntryList />` line to `page.tsx` |
| `src/components/tracker/entry-list.tsx`, `entry-row.tsx` | CLK-8 | CLK-9 and CLK-14 extend `entry-row.tsx` later, one at a time |
| `src/db/seed/**`, `db:seed`, `personas:init` | CLK-17 | users created through better-auth's `user` + `account` (credential) |
| `src/db/seed/customers.ts`, `db:seed:customers`, the pipeline seed step | CLK-18 | insert-if-missing only; never updates or deletes |
| `user.week_start`, `date_format`, `time_format`, `duration_format` | CLK-19 | expand on better-auth's `user`, next to CLK-3's `timezone`; enums `pref_week_start`, `pref_date_format`, `pref_time_format`, `pref_duration_format` (a new value is `ALTER TYPE … ADD VALUE`) |
| `src/server/reports.ts`, `src/app/(app)/reports/**` | CLK-15 | every later report ticket extends these |
