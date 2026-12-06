# Architecture audit (CLK-61, 2026-12-06)

Audited at `origin/dev` 49c2f64 by the architect. Scope: how the app works today, its stack, and how it will behave at
10x the data and 3x the code (scalability, maintainability, data model and indexes, observability). This audit
changes no code. Each finding names the complaint filed for the PM, who turns it into a ticket and orders by value.
Ticket IDs are added at triage.

## 1. How the app works today

Hourglass is one Next.js 16 app (App Router, server components, server actions) with no separate backend. It runs as
a single Node 24 process per environment, in Docker, in front of one Postgres 18 container per environment. All
environments, CI databases, deploy locks and the CD agent run on one Mac, in one Docker Desktop VM.

```mermaid
flowchart LR
  subgraph Browser
    UI["React 19 client components<br/>(timer bar polls every 5 s)"]
  end

  subgraph AppProd["app-prod container :3200 (image hourglass:sha, Node 24, Next standalone)"]
    Proxy["src/proxy.ts<br/>cookie gate: no hourglass cookie, redirect to /login"]
    RSC["Server components<br/>src/app/(app)/*/page.tsx"]
    SA["Server actions<br/>src/app/**/actions.ts"]
    Health["GET /api/health"]
    Ctx["src/server/context.ts getContext()<br/>React cache per request"]
    BA["better-auth 1.7<br/>session cookie to session JOIN user"]
    Mods["src/server/* domain modules<br/>time-entries, clients, projects, tags, members<br/>zod parsing, role checks, workspace_id filter"]
    RL["in-memory rate limiter<br/>(login, sign-up)"]
    DbClient["src/db/client.ts<br/>Drizzle ORM 0.45 + postgres.js pool max 10"]
  end

  subgraph DbProd["db-prod :54323 (postgres:18-alpine)"]
    PG[("user, session, account, verification<br/>workspaces, workspace_members, workspace_invites<br/>clients, projects, tags, time_entries")]
  end

  UI -- "GET page (RSC)" --> Proxy
  UI -- "POST server action" --> Proxy
  Proxy --> RSC
  Proxy --> SA
  RSC --> Ctx
  SA --> Ctx
  SA --> RL
  Ctx --> BA
  Ctx -- "resolveMembership" --> DbClient
  BA --> DbClient
  RSC --> Mods
  SA --> Mods
  Mods --> DbClient
  Health --> DbClient
  DbClient --> PG

  subgraph Envs["Environments (same Docker VM, compose project 'clockify')"]
    Dev["development<br/>app-dev :3000 runs dev tip<br/>db-dev :54321"]
    Test["testing<br/>app-test :3100 runs testing tip<br/>db-test :54322<br/>+ CI throwaway DBs, rehearsal copies,<br/>advisory locks (deploy, cd)"]
    Prod["production<br/>app-prod :3200 runs main tip<br/>db-prod :54323"]
  end

  subgraph Pipeline["Code flow and deploy (scripts/pipeline.ts)"]
    Br["t/CLK-NN branch"] -- "PR, review, pnpm pipeline ci<br/>(migrations, typecheck, lint, unit,<br/>integration, build, e2e)" --> DevB["dev"]
    DevB -- "release PR" --> TestB["testing"]
    TestB -- "release PR" --> MainB["main"]
    CD["pnpm pipeline cd<br/>launchd loop every 60 s, cd lock"]
    DevB -.-> CD
    TestB -.-> CD
    MainB -.-> CD
    CD -- "dev tip" --> Dev
    CD -- "testing tip" --> Test
    CD -- "main tip: pnpm pipeline deploy" --> Steps
    Steps["1 build: git archive, docker build<br/>2 test: migrate db-test, swap app-test, smoke<br/>3 backup: pg_dump prod (keep 10)<br/>4 rehearsal: restore backup on db-test,<br/>migrate, old app smoke with writes<br/>5 prod: migrate, swap app-prod, health, smoke<br/>6 failure: swap back, never auto-restore"]
    Steps --> Prod
  end
```

**A request, end to end.** The browser asks for `/tracker`. `proxy.ts` only checks that a `hourglass.*` session cookie
exists. The page calls `getContext()`, which asks better-auth for the session (one query: `session` joined to `user`
by token) and then resolves the workspace membership (one query). Both are cached for the rest of the request. The page
reads data through `src/server/*` modules, which take the workspace and role from that context, never from input, and
filter by `workspace_id`. A server action, such as starting the timer, is a POST to the same page URL and follows the
same path. Timer writes take a per-user advisory lock in a transaction, and a partial unique index guarantees one
running timer per user.

**Authentication.** better-auth with email and password. Sessions live in Postgres for 30 days, refreshed daily.
No `/api/auth` route is mounted: sign-up, login and logout are our own server actions, rate limited in process memory.

**Data layer.** Drizzle schema in `src/db/schema/` (one file per owning ticket), SQL migrations committed in
`drizzle/`, applied under an advisory lock. Tenancy is the `workspace_id` column: application-level, with composite
foreign keys so a project can't point at another workspace's client.

## 2. Stack

| technology | version (lockfile / runtime) | fits? |
|---|---|---|
| Node.js | 24 (`.nvmrc`, `node:24-alpine`) | Yes. Current LTS line. The base image is a floating tag, not pinned by digest. |
| Next.js, App Router, server actions | 16.5.0 | Yes for this size: one deployable, no API layer to keep in sync. Server actions are public POST endpoints, so each must authenticate on its own (it does today by convention; see A9). Scaling out needs shared state (rate limiter) first. |
| React | 19.3.1 | Yes. |
| TypeScript, strict | 5.9.3 | Yes. |
| Tailwind CSS + shadcn/ui on Base UI | 4.3.3, shadcn 4.24, @base-ui/react 1.9 | Yes. Note: `shadcn` (a CLI) sits in `dependencies`, and `cn` is the npm package `cn@0.5.2` instead of the usual `clsx` + `tailwind-merge`. Left to the dependency review (CLK-59). |
| PostgreSQL | 18.7 (`postgres:18-alpine`) | Yes. Default settings: `shared_buffers` 128 MB, `max_connections` 100, no `statement_timeout`, `lock_timeout` or `idle_in_transaction_session_timeout` (A3). PG 18's B-tree skip scan already rescues some queries the indexes don't fit (Q8, Q11). |
| Drizzle ORM + drizzle-kit | 0.45.4, 0.31.11 | Yes: typed SQL, no hidden N+1. Limit: its migrator runs all pending migrations in one transaction, so `CREATE INDEX CONCURRENTLY` can't be used (A3). |
| postgres.js | 4.2.0 | Yes. One pool of 10 per process. |
| better-auth | 1.7.29 | Yes. Sessions in Postgres. Its cookie cache is off, so every request reads the session table (A8). |
| zod | 4.6.7 | Yes. Used at server entry points (CLK-49 extends it to all of them). |
| date-fns, date-fns-tz | 4.4.0, 3.2.0 | Yes. Time-zone math is isolated in `src/lib/time`. |
| Vitest, Playwright | 5.1.2, 1.65.2 | Yes. 288 unit, 110 integration and 43 e2e cases, plus 3 smoke tests. |
| ESLint, libpg-query | 10.16, 18.3.0 | Yes. libpg-query gives the migration checker Postgres's own parser. |
| pnpm | 12.26.0 | Yes. |
| Docker Compose, one Mac | Docker Desktop VM: 7.75 GiB, 10 CPUs | Fine for development. For a product with paying customers it is the weakest link: one host, one VM, shared with agent tooling (A1, A5). |

**Verdict.** The technology choices are mainstream and fit a small multi-tenant SaaS. They scale vertically for a long
way. The risks are in how the app is run (shared VM, backups, timeouts, no error logs) and in some conventions that
will drift as more modules arrive, not in the frameworks themselves.

## 3. Method

- Code read at 49c2f64: `src/` (8.3k lines), `scripts/` (5.0k), `tests/`, `infra/`, `drizzle/`, docs.
- **Volume test** on a throwaway database `audit_clk61_*` on db-dev, built from `drizzle/0000–0004` and dropped
  after the run. Seed: one large workspace (50 users, 3 years, 328,500 entries, 200 clients, 1,000 projects,
  300 tags) and 2,000 small workspaces (10,000 users, 1.8M entries). Total 2.13M `time_entries` (468 MB, 213 MB of
  it indexes), 10% of users with a running timer. Scripts and raw output:
  [`architecture-2026-12-06/`](architecture-2026-12-06/) (`seed.sql`, `explain.sql`, `explain-cold.log`). Production
  was not queried.
- Timings are **cold-cache, single runs** on a laptop: good for comparing plans, not as absolute latency. A second
  (warm) pass, a pgbench run of the poll queries and a CREATE INDEX timing were planned, but that run's seed pushed
  the Docker VM into OOM and db-dev restarted (finding A1). They were not retried, so as not to put db-prod at risk.

## 4. Findings

Ordered by the value I'd suggest. Cost: S under half a day, M one to two days, L more.

### A1. Production Postgres can be OOM-killed by agent tooling in the shared Docker VM (sev 1)
**Evidence.** During this audit, db-dev logged `background writer process (PID 66) was terminated by signal 9:
Killed` at 12:02:01 UTC, then crash recovery. The VM has 7.75 GiB and was running 76 containers, 63 of them
`crystaldba/postgres-mcp` (about 70 MiB each, about 4.4 GiB together) next to db-prod and app-prod. No compose
service has `mem_limit` or `mem_reservation` (`infra/docker-compose.yml`). The Linux OOM killer picks whichever
process it scores highest, and db-prod's processes are candidates like any other.
**Risk.** A burst of agent sessions or one heavy query in development can crash production's database. It recovers
via WAL replay, but in-flight requests fail and a repeated kill means downtime.
**Recommendation.** (1) Reap leaked MCP containers and start them with `--rm`, one per session (ai-setup).
(2) Give db-prod and app-prod a `mem_reservation` and the dev/test services a `mem_limit`. (3) Raise the VM's memory
(Docker Desktop setting, a human step). (4) Alert on `terminated by signal 9` in DB logs (fits CLK-56).
**Cost** S. **Payoff** removes the one way development work can take production down today.
**Complaint** `20261206-0610-architect-prod-db-oom-shared-vm.md`.

### A2. Reports have no index: every workspace report scans the table (sev 2)
**Evidence.** The only `time_entries` index for reads is `(workspace_id, user_id, started_at desc)`, made for
"my entries". A workspace-wide year report by day (Q9, the shape CLK-15/20/21/22 need) did a **parallel seq scan of
all 2.13M rows: 920 ms**, removing 673k rows per worker. A one-month summary by user (Q8) took 135 ms through a skip
scan of the same index. Both grow with the whole table, not with the rows asked for.
**Recommendation.** Add `time_entries (workspace_id, started_at)` with `INCLUDE (user_id, duration_seconds,
billable)`, and `project_id` once CLK-13 lands. Ship it with CLK-13 or before CLK-15, while the table is small enough
for a plain `CREATE INDEX` to take milliseconds. Revisit summary tables only if reports over years get slow.
**Cost** S. **Payoff** reports cost O(rows in range) instead of O(all entries), at any data volume.
**Complaint** `20261206-0611-architect-reports-index.md`.

### A3. Migrations block writes while they run, and nothing times out (sev 2)
**Evidence.** Drizzle's migrator wraps all pending migrations in one transaction
(`drizzle-orm/pg-core/dialect.js`, `migrate` uses `session.transaction`). So `CREATE INDEX CONCURRENTLY` is
impossible, and the migration checker classes plain `CREATE INDEX` as always-allowed expand
(`docs/schema-contract.md`). A plain CREATE INDEX holds a SHARE lock, which blocks every insert, update and delete on
the table until it finishes. At 10x data that means minutes with no timer starts or stops. On top of that, db-dev,
and by the shared `x-db` anchor db-prod too, runs with `statement_timeout`, `lock_timeout` and
`idle_in_transaction_session_timeout` all `0`. A migration waiting for a lock queues every later writer behind it,
and a stuck transaction holding a user's timer advisory lock is never cut off.
**Recommendation.** (1) The migrator sets `lock_timeout` (e.g. 5 s) and fails fast, and the deploy retries.
(2) The app's connection sets `statement_timeout` (e.g. 15 s) and `idle_in_transaction_session_timeout` (e.g. 30 s).
(3) Add a non-transactional migration kind (a header such as `-- concurrently: CLK-NN`) that runs one
`CREATE INDEX CONCURRENTLY` on its own, and have `pnpm migrations` refuse a plain CREATE INDEX on an existing table.
**Cost** M. **Payoff** zero-downtime schema changes as data grows. Bounded damage from any hung query.
**Complaint** `20261206-0612-architect-migration-locks-timeouts.md`.

### A4. Production writes no error logs, so nothing can watch it (sev 2)
**Evidence.** The only `console.*` call in `src/` is the boot check in `src/instrumentation.ts`. There is no
`onRequestError` hook, no `error.tsx` or `global-error.tsx`, no request ID, and no error reporting service. Health
(`/api/health`) only pings the DB. The compose services set no `logging:` options, so Docker's json-file logs grow
without rotation. CLK-56 (production watch) plans to scan app-prod's logs for error lines, but the app writes none
beyond Next's defaults.
**Recommendation.** Export `onRequestError` from `instrumentation.ts`, writing one JSON line per error (time, route,
digest, workspace and user IDs, no PII or bodies). Add `error.tsx` and `global-error.tsx` boundaries that show the
digest. Set log rotation in compose. Let CLK-56 key on those lines. Metrics can wait.
**Cost** S. **Payoff** errors customers hit become visible within one watch pass instead of when a customer complains.
**Complaint** `20261206-0613-architect-error-logging.md`.

### A5. Backups happen only at deploy time, on the same disk (sev 2)
**Evidence.** `pg_dump` runs only as step 3 of `pnpm pipeline deploy`, into `.ai-setup/backups/` in the main checkout,
keeping 10 (`docs/operations.md`, `scripts/lib/deploy/history.ts`). There is no scheduled backup and no off-host copy.
The restore path is excellent: every backup is restored and its row counts compared before it's trusted.
**Risk.** Data loss after the last deploy is unbounded. If no release happens for three days, three days of customer
time entries are at risk. Losing the Mac's disk loses the DB and every backup together.
**Recommendation.** A scheduled backup (hourly, reusing `backupProduction`) under the CD agent, with retention, plus
an off-host copy (needs storage the user sets up: a `human-required` ask). Later: WAL archiving for point-in-time
recovery.
**Cost** S for the scheduled backup, M with off-host. **Payoff** at most one hour of data loss, and the data
survives the loss of the machine.
**Complaint** `20261206-0614-architect-scheduled-backups.md`.

### A6. Server modules follow four different conventions (sev 3, maintainability)
**Evidence.** Each module in `src/server/` invented its own shape:
- Context: `time-entries.ts` calls `getContext()` itself. `clients.ts`, `projects.ts` and `tags.ts` take a context
  argument. `members.ts` takes `(db, ctx)`. `account.ts` takes a `Session`.
- Result types: `EntryResult` `{code, error}`, `catalog-common` `Result` `{error: code, message}`, `TagResult`
  (a copy of the same), `members` `Result` `{error: string}`.
- Three identical role checks: `canManageTeam` (`roles.ts`), `canManageCatalog` (`catalog-common.ts`) and
  `canManageTags` (`tags.ts`), all `owner || admin`.
- `pgErrorCode` and `PG_UNIQUE_VIOLATION` are copied in `tags.ts` and `catalog-common.ts`. `escapeLike` and
  `scoped()` repeat per module.
Today that's 2.1k lines. With reports, rates, timesheets and calendar (CLK-15 to CLK-29) about to add modules, each
builder copies whichever neighbour it opens, and permission rules can drift apart: the day "admin" loses a right in
one place, the other two copies still grant it.
**Recommendation.** Choose one module shape: `fn(ctx: Ctx, input: unknown): Promise<Result<T, Code>>`, with the context
passed in so the module is testable, and `getContext()` called only in actions and pages. Use one `roles.ts` with
named capabilities, one `errors.ts` (pg codes, result helpers) and one `sql.ts` (escapeLike, scoping). Migrate tags,
members and time-entries onto it in one refactor ticket. Write the pattern into the project CLAUDE.md, and let
CLK-58's duplication check keep it there.
**Cost** M (mechanical, covered by existing integration tests). **Payoff** new modules copy one pattern, and a role
change is one edit.
**Complaint** `20261206-0615-architect-server-module-conventions.md`.

### A7. Users can't be deleted, and the user foreign keys have no indexes (sev 3, data model)
**Evidence.** `time_entries.user_id` references `user` with no `ON DELETE` (NO ACTION), so deleting any user with
entries fails. `time_entries.created_by` (ON DELETE SET NULL) and `workspace_invites.invited_by` have no index, so
the FK check on a user delete is a seq scan: Q10 took **566 ms over 2.13M rows**. `user_id` is reachable only
through the partial running-timer index or as the second column of the composite index: Q11 took **2.0 s** with
PG 18's skip scan. No product flow deletes users yet, but account deletion is a standard customer (and GDPR)
request, and the product has to decide who owns a removed person's entries.
**Recommendation.** Decide the policy first (keep entries and anonymise the user, or reassign them). Then add
indexes on `time_entries(created_by)` and `workspace_invites(invited_by)`, and make the `user_id` FK match the
policy (expand/contract: new `NOT VALID` FK, validate, drop old).
**Cost** S for the indexes, M with the deletion feature. **Payoff** account deletion becomes possible and stays fast.
**Complaint** `20261206-0616-architect-user-fk-indexes-deletion.md`.

### A8. Timer polling costs one server action and 3 queries per tab every 5 s (sev 3, scalability)
**Evidence.** `timer-bar.tsx` calls `getTimerAction()` every 5 s (`POLL_MS`) while the tab is visible, and again on
focus. Each call is a full server action: better-auth session lookup (session joined to user, Q1), membership (Q2),
running timer (Q4). Each query is an index lookup (cold: 2.1 ms, 3.7 ms, 0.06 ms), so the database isn't the
bottleneck. The cost is in requests: 12 per minute per open tab, so 1,000 open tabs make 200 requests and 600 queries
per second for one Node process with a pool of 10. Each tab polls on its own.
**Recommendation.** Poll every 15 to 30 s, and only while the tab is visible and focused. Share one poll across a
user's tabs with `BroadcastChannel`. Turn on better-auth's `session.cookieCache` (e.g. 5 min) to skip the session
query on most requests. The stop-elsewhere UX keeps working through the focus refresh.
**Cost** S. **Payoff** about 3 to 6 times fewer requests for the most frequent call in the app.
**Complaint** `20261206-0617-architect-timer-poll-load.md`.

### A9. Two conventions have no enforcer (sev 3, maintainability)
**Evidence.** The project CLAUDE.md's "Rules and their enforcers" table covers boundaries, `workspace_id` and
migrations. Two conventions from the same file have no check:
- "Durations are integer seconds, timestamps `timestamptz`": nothing fails if a new column is `timestamp` without a
  time zone. A schema walk like `tests/integration/schema-workspace-id.test.ts` would catch it.
- "Every server action calls `getContext()`, and every query filters by `workspace_id`": enforced only by review and
  per-module tests. Tenancy is application-level, with no row-level security. This belongs to CLK-60 (security audit:
  tenant isolation) and CLK-49 (every entry point parses input), so no new complaint for it.
**Recommendation.** Add the timestamptz and integer-duration walk to the schema test and register it in the enforcers
table.
**Cost** S. **Payoff** a whole class of time-zone bugs can't be merged.
**Complaint** `20261206-0618-architect-enforce-time-column-types.md`.

### Accepted for now (no complaint)
- **Single instance, in-place deploy swap.** `swapApp` recreates app-prod with `up --detach --no-deps`, so every
  deploy has a few seconds of downtime, and the in-memory rate limiter assumes exactly one process
  (`src/server/rate-limit.ts` says so). That's fine at today's traffic. Revisit when traffic needs a second instance:
  first move the limiter to Postgres, then use a blue/green pair behind a proxy.
- **Connection budget.** One pool of 10 per environment against `max_connections` 100 is plenty for one instance.
  db-test also carries CI throwaway DBs, previews, e2e servers (a pool each), rehearsals and the deploy and cd locks.
  CLK-51/CLK-66 already cover the lock side. A pooler (PgBouncer) only matters with several app instances.
- **Unpaginated catalog lists.** `listProjects` with a search over 1,000 projects took 145 ms cold (Q13), and
  `listMembers` 99 ms (Q14), both index-led. Fine until a workspace has tens of thousands of projects.
- **Platform code share.** `scripts/` (deploy, CD, locks, throwaway DBs, migration checks) is 5.0k of 13.3k lines of
  TypeScript, and much of it is generic. It's well tested (11 of 19 integration files). Consider moving the generic
  parts into ai-setup once a second project needs them.

## 5. What is already good (keep it)
- **Tenant scoping by construction.** The workspace comes only from the session (`context.ts`), and composite FKs
  `(workspace_id, id)` stop cross-workspace links in the database itself.
- **Invariants in the database.** One running timer per user (partial unique index plus advisory lock), consistent
  durations, and 999-hour and year-2000 bounds as CHECK constraints.
- **Indexes fit today's hot paths.** Session by token, membership, running timer, and the tracker's two-week page all
  use an index scan (Q1 to Q7). The two-week page read 84 rows from 66 buffers cold.
- **Migration safety.** Expand/contract is checked with Postgres's own parser, and the deploy rehearses each migration
  on a restored copy of production with the old app writing to it. Backups are proven restorable on every deploy.
- **Pipeline discipline.** A CI record per SHA, an exclusive deploy lock, pinned SHAs and automatic rollback.

## 6. Follow-ups for the PM

| # | complaint (inbox) | sev | cost | payoff |
|---|---|---|---|---|
| A1 | `20261206-0610-architect-prod-db-oom-shared-vm.md` | 1 | S | prod DB can't be OOM-killed by dev tooling |
| A2 | `20261206-0611-architect-reports-index.md` | 2 | S | reports scale with range, not table size; do before CLK-15 |
| A3 | `20261206-0612-architect-migration-locks-timeouts.md` | 2 | M | zero-downtime index changes; hung queries cut off |
| A4 | `20261206-0613-architect-error-logging.md` | 2 | S | errors visible; makes CLK-56 useful |
| A5 | `20261206-0614-architect-scheduled-backups.md` | 2 | S–M | RPO 1 h, survives disk loss |
| A6 | `20261206-0615-architect-server-module-conventions.md` | 3 | M | one module pattern before 10 more modules |
| A7 | `20261206-0616-architect-user-fk-indexes-deletion.md` | 3 | S–M | account deletion possible and fast |
| A8 | `20261206-0617-architect-timer-poll-load.md` | 3 | S | 3–6x fewer requests on the hottest call |
| A9 | `20261206-0618-architect-enforce-time-column-types.md` | 3 | S | time-zone column bugs can't merge |
