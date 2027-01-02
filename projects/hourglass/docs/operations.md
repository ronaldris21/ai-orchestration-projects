# Operations: deploys, backups, restores, rollbacks

Production (`http://hourglass.localhost:3200`, `db-prod`) holds customer data. It changes only through `pnpm run pipeline deploy --env production` and
`pnpm run pipeline rollback --env production`. Code: `scripts/lib/deploy/`. Containers: `infra/docker-compose.yml` (`app-test`, `app-prod`
sit behind the `app` profile, so a plain `docker compose up -d` never recreates them). **Never run a plain
`docker compose up -d`: compose recreates every database whose settings differ from that checkout's file. That is
db-dev and db-test (it hosts the deploy and cd locks and every CI database), and db-prod too once CLK-101 changes its block.**

## Deploy: `pnpm run pipeline deploy --env production` / `pnpm pipeline deploy-testing`
Branch flow (TEAM.md): ticket → `dev` → `testing` → `main`. Each env takes only a clean tree whose HEAD (on the branch
or detached) is exactly the `origin/main` tip (`deploy`, steps 1–5) or the `origin/testing` tip (`deploy-testing`, steps
1–2, including 1b). `--env testing --allow-branch` ships any other commit to **testing only**. `pnpm pipeline <name>` takes
**no arguments** (pnpm 12 rejects them), so write `pnpm run pipeline deploy --env production` or `pnpm run pipeline deploy --env testing`.

**Strict options (CLK-320).** Production is always named: `deploy` and `rollback` without `--env` refuse and print the
command. They, `preflight`, `deploy-dev`, `cd`, `cd-once`, `cd:install`, `cd:uninstall`, `nightly:install` and
`nightly:uninstall` exit 2 before doing anything on an unknown
option, an extra word, a repeat (only `--only` may repeat), a missing or bad value, `=` or `--` (`scripts/lib/command-args.ts`). Options are written
`--name value`.

0. **deploy tests** (CLK-246; before the lock): the deploy test chain must have passed on the tree being deployed, see "Deploy tests".
0b. **preflight** (CLK-297): stop before anything changes unless the deploy knows which commit app-prod runs, with its image and
   commit here, its database holding recorded migrations, and `[::1]:3200` ours or free. An unreadable app-test only warns.
   `pnpm run pipeline preflight` runs the same checks from any clean checkout, read-only and without the lock. Docker reads stop after 60 s.
   - **A first production deploy is declared:** `pnpm run pipeline deploy --env production --first-production-deploy`, accepted only with no
     container, no record, an empty database and free addresses. If it stops after its migrations began and before app-prod exists, a retry is refused; the owner recreates that database.
   - **Settings:** a production deploy, any rollback and `preflight` refuse when this checkout's `.env.production` is not the main
     checkout's (an old copy would bring a rotated secret back). A deploy checks it before the deploy tests and again under the lock. The message has the `cp` line and never a value or a hash.
1. **build**: `git archive <sha>` → `docker build -t hourglass:<sha12>`. Reuses the image if that commit was built before.
1b. **regression** (CLK-102; every deploy with a testing step, before `test`): the full e2e suite (`tests/e2e` of the
   pinned commit, minus `NOT_IN_RELEASE_GATE` in `tests/e2e/release-gate.ts`) against the release image
   `hourglass:<sha12>`, in a throwaway container `hourglass-regression-<sha12>-<hex>` (127.0.0.1, a 33xx port, the compose
   network, `--memory 768m`, labels `hourglass.role=regression` and `hourglass.owner-pid`), backed by a fresh migrated
   `ci_*` database on db-test, never `hourglass_test`. Target **180 s**, hard bound 10 min (`--global-timeout`) with a
   12 min watchdog; the `✔ regression` line reports the seconds and flags a run over the target. Playwright runs with an
   allow-listed environment (`inheritEnv: false`: no `DOCKER_HOST`, `DATABASE_URL`, tokens, `PG*` or `HOURGLASS_*`) and
   the e2e globalSetup refuses any database but a `ci_*` one on :54322, any app but a loopback 33xx port, and checks
   `select current_database()`. The `.env.testing` URL and the `ci_*` URL go through one shared guard
   (`src/db/target-guard.ts` `dbTargetProblem`, specs in `scripts/lib/db-targets.ts`): no query string, fragment,
   second host, `%` in the path or `PG*` variable, never :54323 or a `rehearsal_*` name. The same guard now stops the
   `test` step's migrate on a redirected `.env.testing` URL.
   - **A red, refused or stopped regression stops the deploy before `test`**: `hourglass_test`, `app-test` and production
     are untouched and keep their images, the failure line (`DEPLOY FAILED <tag> at regression: <file:line> failed …`,
     also in `deploys.tsv` and CD's note) names the first failing spec, and artifacts (traces, `report.json`, newest 10
     kept) are in `.ai-setup/runs/deploy-regression/`. A green run removes them. Flaky? Retries are 0, as in CI: fix the
     flake, then re-run the deploy or `pnpm run pipeline cd --once --retry`.
   - **Cleanup**: `finally`, inside `inRecovery` (so a stopped deploy still cleans up), removes every regression container
     labelled with this process's pid, even if the container start was interrupted (a second pass 2 s later catches a
     daemon that finished creating it), then drops the `ci_*` database. A deploy killed with SIGKILL leaves them for the
     next deploy's start-of-run sweep (dead-owner containers) and `sweepOrphanDbs` (databases older than 2 h).
   - **Connections**: by code the regression peaks at **29** db-test connections of its own (release container 10, 3 Playwright
     workers x 2, the seeded-login seed child 10, globalSetup 1, create and migrate 1, admin 1), so the deploy's peak
     is **30 with the `deploy` lock** (measured: 13 to 24 over the baseline, 10 to 12 on its own database; CLK-127 re-measures). db-test has `max_connections` 100 and CI plus MCP sessions can already near it
     (CLK-92, CLK-127 caps the pools). When Postgres refuses with 53300 the message starts with
     `db-test out of connections (53300), not a product failure`: nobody should chase a spec. Re-run when CI is idle.
   - The suite's `pnpm exec` (seeded-login.spec.ts) runs with `pnpm_config_verify_deps_before_run=false`: by default pnpm
     installs into the export's `node_modules`, which is a symlink to the shared checkout's.
   - Test hooks: `HOURGLASS_DEPLOY_BREAK_REGRESSION=1` makes `health.spec.ts` fail for real, and
     `HOURGLASS_DEPLOY_REGRESSION_SPEC=tests/e2e/<name>.spec.ts` runs one spec (the `✔` line and the deploy record end with
     ` (only <spec>)`). Both are refused for production, rollback and CD.
2. **test**: apply db-test's memory limit live (`docker update`; never a restart, the locks and CI databases live on
   db-test), migrate the testing DB and grant the app role ("App database role" below), swap `app-test`, wait until `/api/health` reports the new version, run the
   smoke suite (`tests/smoke` from the pinned commit: signed out, read-only) against :3100. On failure `app-test`
   goes back to its previous image (migrations stay: expand-only).
3. **backup**: `pg_dump` production to `.ai-setup/backups/prod-<UTC time>-<sha12>.dump` (gitignored, mode 600,
   `.partial` until complete), with row counts from the same snapshot. Keeps 10; pruned only once step 4 passes.
4. **rehearsal**: restore *that backup file* into `rehearsal_<sha12>_<ms>_<hex>` on the testing server, and require
   its row counts to equal production's (so every backup is proven restorable) → migrate the copy (a second run must
   be a no-op) → no table or row lost → boot the new image on the copy → drop it. Production is untouched so far.
5. **prod**: refuse unless `[::1]:3200` is free or app-prod's own binding, migrate production (`pnpm db:migrate` refuses it), grant the app role and check it (a failure ends the deploy before the swap), swap `app-prod` (`up --no-deps --force-recreate`), wait for health on `127.0.0.1` and `[::1]`, smoke-test `http://hourglass.localhost:3200` (CLK-181, "Production URL and sessions").
6. **on failure or stop in step 5**: swap `app-prod` back to the previous image and print the restore command. The
   database is **never** restored automatically: expand → migrate → contract keeps the old version working.
7. Every run appends a line to `.ai-setup/deploys.tsv` (time, action, sha, result, duration, previous sha, failed step).

## Race safety
- `deploy` and `rollback` hold one exclusive lock, `deploy` (`scripts/lib/lock.ts`: a Postgres advisory lock on the
  testing server, exactly one holder, freed when the holder exits or dies). A second run exits at once with
  `deploy in progress by <pid> since <time>` (exit 75 from `pnpm run pipeline deploy --env production`; `pnpm pipeline deploy-testing` reports it as exit 1) and changes nothing.
- A dropped lock connection loses the lock at once and fires `lock.signal`. A lock check that gets no answer stays
  unknown for up to 10 s (one query, 3 growing windows, never re-sent) before the lock counts as lost, so a silent loss
  is noticed within about 22 s (2 x 10 s + the 2 s heartbeat). The loss message says `timeout-exhausted`,
  `connection-closed`, `not-held` or `check-error`. `lock.assertHeld()` runs at every step and right before the
  backup, the production migrate and the app-prod swap; the "held" answer that lets one start is at most 2.5 s old.
  A lost lock stops the run like a signal (below).
- Every deploy and rollback checkpoint after the pre-build one waits until 32 s after the lock was acquired (22 s
  detection + the 10 s child-kill grace, `DEPLOY_SETTLE_MS`), so an earlier holder that silently lost the lock has
  stopped its commands. A rollback or a cached-image testing deploy therefore takes about 30 s longer (CLK-110). The
  old holder's in-process work and its swap-back are not fenced (follow-up).
- The commit is pinned at the start: image, migrations, rehearsal and smoke suite all come from `git archive <sha>`.
- Each rehearsal copy has a unique name, an advisory lock held by its run, and its owner (`pid`, `host`) in its
  database comment (CLK-1's record). The sweep drops a copy only if that lock is free and the owner pid is dead.
- Stopping (SIGINT/SIGTERM/SIGHUP or lock lost; `guard.ts`) is sticky: running children are killed and awaited, and
  nothing new starts (a check right before backup, migrate and swap). A migration in flight commits or rolls back in
  its transaction (the runner's lock-timeout retries, up to 4 attempts, are not interrupted by a stop yet, so a stop can
  wait minutes during a blocked migration); the swap then never starts and the old container keeps serving. If the swap had started, app-prod
  is swapped back. Only then is the run recorded, the lock released and the exit non-zero. A 2nd signal only logs.

## Migration locks and timeouts (CLK-70)
- The migrator (`scripts/lib/migrate.ts`) runs each migration in its own transaction with `lock_timeout` 5 s, set after
  the advisory lock is taken. A lock timeout (SQLSTATE `55P03`) is retried 4 times with 1 s, 3 s and 9 s backoff; any
  other error fails at once. `statement_timeout` is 0 on the migrator, so a build is never cut off.
- A migrator waiting for another migrator's advisory lock polls `pg_try_advisory_lock` every 250 ms instead of blocking: a
  blocked waiter would hold a snapshot that the holder's `CREATE INDEX CONCURRENTLY` waits for, and Postgres would abort one
  of them with a deadlock (40P01).
- A deploy that fails with `<tag>: canceling statement due to lock timeout` met a long transaction that held a lock the
  DDL needs. The old app keeps serving and the swap never started. Find the holder with `pg_stat_activity` and
  `pg_locks`, then re-run the deploy. Earlier migrations of the run stay committed (every pending migration is
  expand-only, so the old app runs on any prefix).
- A `-- concurrently:` migration waits up to 60 s per attempt for older transactions, blocking no writer. An interrupted
  build leaves an INVALID index; the next run drops it and rebuilds. `pg_dump` omits invalid indexes, so the rehearsal never
  reproduces one left in production; only `tests/integration/migrate-concurrently.test.ts` covers the repair.
- A `-- concurrently:` migration (UNIQUE or not) that fails has one of these messages. Each one recorded nothing:
  - `<tag>: UNIQUE index <name> on <table> must include primary key column(s) …` with no "already exists" prefix: the
    migration's own SQL leaves a primary-key column out (or wraps it in an expression, `COLLATE` or an operator class), or
    the database's primary key differs from the Drizzle snapshot that `pnpm migrations` judged (drift). Nothing was built.
    Fix or regenerate the migration; for drift, find out why the database differs before anything else.
  - `<tag>: a same-named index already exists and does not match: index <name> differs from the migration's statement in
    <fields>; found <definition>` (or `… must include primary key column(s) …`, or `index <name> exists but is (not)
    unique`): an earlier crash or a hand-made `CREATE INDEX` left an index with that name that is not the one the migration
    asks for. The rule is exact match (CLK-175): the found index must equal what the migration's statement builds on an
    empty temporary copy of the table, so `<fields>` names what differs, from: access method, uniqueness, NULLS NOT
    DISTINCT, constraint, key columns (an extra, missing or reordered one included), INCLUDE columns, collations, operator
    classes, sort order, expressions, WHERE predicate. The message ends with the found definition. A leftover spelled
    differently but built the same (`public.`, `USING btree`, `ASC`, extra parentheses) is accepted. Drop the leftover with
    `DROP INDEX CONCURRENTLY`, or rename the migration's index, then re-run.
  - `<tag>: cannot create the temporary probe table … (42501): the migrator role needs the TEMP privilege on the database`:
    the exact-match check builds the statement on a `CREATE TEMP TABLE` copy of the table, so the role that runs migrations
    needs `TEMP` on the database (PUBLIC has it by default; the bootstrap superuser always does). Run
    `GRANT TEMP ON DATABASE <db> TO <migrator role>`, then re-run. Nothing was built, and `lock_timeout` is reset.
  - `55P03` (`canceling statement due to lock timeout`) on a concurrently migration can also come from that probe: the copy
    takes a brief ACCESS SHARE lock on the table, so it waits only behind an ACCESS EXCLUSIVE lock. It is retried like any
    other 55P03.
  - `only the public schema is supported`: the migration targets another schema. Move the index to `public`.
  - `has no primary key (or its primary key is deferrable)`: the table can't take a UNIQUE concurrent index at all.
- App connections (`src/db/client.ts`) carry `statement_timeout` 15 s and `idle_in_transaction_session_timeout` 30 s as
  startup parameters, and `application_name = hourglass-app`: `select application_name, count(*) from pg_stat_activity group by 1`
  shows whether a running container has them.
- **Rollback is one-way once a `-- concurrently:` migration is on `origin/main`.** Until then, reverting CLK-70 restores
  Drizzle's `migrate()`, which reads our `__drizzle_migrations` rows correctly. After the first concurrent migration
  deploys, Drizzle's `migrate()` fails on every fresh database (CI throwaway DBs, previews, e2e) with "cannot run inside a
  transaction block", and deleting the migration is refused (`deployed-edit`). So a runner bug is fixed forward with a
  PR that corrects `scripts/lib/migrate.ts`. `pnpm run pipeline rollback --env production` (app image only) keeps working throughout.

## App database role (CLK-85)
`hourglass_app` is the restricted role the app will connect as. **Today it cannot log in and the app still connects as the
owner**; CLK-104 switches. `scripts/lib/app-role.ts` holds the map (`APP_GRANTS`), the grants and the check.

- **What it may do**: SELECT, INSERT, UPDATE and DELETE on every table in `public`, except the tables in
  `APP_GRANTS.narrowed` (`time_entry_tombstones`: no UPDATE; `workspace_currency_changes`: SELECT and INSERT only;
  `billing_open_checkouts`: no UPDATE), and
  USAGE, SELECT on sequences. Never TRUNCATE, DDL, the `drizzle` schema, or anything on the server as a whole.
- **A new table gets the default without an edit.** One that needs less (a log the app only writes) adds an entry to
  `APP_GRANTS.narrowed`. One that needs more is a design change, not an entry.
- **When**: after the migrations on every `pnpm db:migrate`, in the deploy's test step and in its prod step before the
  swap (`migrateDatabase`). One transaction: a failure changes nothing and the old app keeps serving. It blocks no read or
  write of the app, waits at most 5 s for a lock, and writes nothing when the database already matches.
- **"the app role does not match its grant map"**: the message names each table and privilege. A missing privilege is put
  back by the next run. An extra one was granted by hand and stays until it is revoked; on production that is a pipeline
  change, never a manual statement.
- **Apps on a throwaway database** (CI, previews, the deploy's regression, the new image on its rehearsal copy and
  `pnpm prove:error-log`) log in as `<database>_app`, a role of their own with the same grants and a random password, dropped
  with the database. A killed run's login goes with its database in the next sweep, and CI's sweep drops one whose database
  is already gone. Each of these runs, previews aside, fails when its app is connected as anyone else. So a table without the
  right grant stops a deploy at `regression` or `rehearsal`, before an environment is touched.
- **The old image of a rehearsal** connects as the owner, as it does in production: no image says yet that it was tested with
  the restricted role.
- **Removing it** (only while nothing connects as it): in every database that has grants, `DROP OWNED BY hourglass_app`,
  then once per server `DROP ROLE hourglass_app`. On production only as a pipeline step in a ticket of its own.

## Ports and the testing server's address (CLK-474)
**Ports** are written once, in `src/config/ports.ts`, as constants. The database guards judge by them, so no variable moves
them. The compose files and the code under `scripts/lib/deploy/`, `scripts/lib/cd/` and `scripts/hg/` keep their own numbers;
`tests/unit/ports.test.ts` compares the compose files with `PORTS`, and `tests/unit/ports-pin.test.ts` writes this product's
numbers out.

**Throwaway databases** are made, dropped and swept through the testing server's own database, as its owner. The address is
`TEST_ADMIN_DATABASE_URL` when the shell sets it, else `DATABASE_URL` in `.env.testing` (`testingAdminUrl` in
`scripts/lib/db.ts`).
- Either address is judged before the first connection: this machine, the testing port, the testing database by name, no
  `PG*` variable, no query string, no second host. A refusal starts with `refusing TEST_ADMIN_DATABASE_URL:` or
  `refusing the address in .env.testing:` and never shows the address. A refused variable does not fall back to the file.
- The variable is for a checkout without a `.env.testing`. None of our scripts sets it. Commands that `cd` and the nightly run start
  don't inherit it, and the release gate's tests refuse to run with it. A deploy started by hand passes the shell's whole
  environment to most of its commands, this variable included (in the environment, never as an argument). Its password is masked
  in everything the scripts print.
- **It does not cover CI slots, port claims and the other locks yet**: `scripts/lib/lock.ts` still reads `.env.testing`. So
  `pnpm pipeline ci`, `pnpm pipeline preview`, `pnpm test:e2e` and `pnpm test:visual` need that file even when the variable is
  set. CLK-474 part 2 changes that.

## Rollback: `pnpm run pipeline rollback --env production`
Swaps `app-prod` to the newest successful `origin/main` deploy older than the running one (from `deploys.tsv`,
skipping commits rolled back away from; after a failed deploy, the image it replaced), checks health and smoke.
It never touches the database. Running it again goes one more deploy back. It keeps the current compose settings: undo
one through dev → testing → main. Rolling back across CLK-181 has consequences: see "Rolling back across CLK-181".

**It refuses when one step back could be wrong (CLK-297):** production can't be read, or its last swap (a deploy's or a rollback's) failed, so it is
already on the version you want; or a `--to` moved it since its last good deploy (the refusal prints the line to type for each
version). Then a person names the version: `pnpm run pipeline rollback --env production --to <sha12>`.
- It needs a terminal (exit 2 without one). It shows what runs, the target and its last deploy, and the database's migrations, says
  `NOT TESTED on this database` when that version never met this schema, and goes on only after you type `production`.
- It takes any commit with a good production deploy that is on origin/main and still has its image, the running one included (that
  restarts it). For any other it lists the last three it would take. Same lock, checks, smoke and record as a plain rollback.

### When the deploy can't tell what production runs
The deploy stops at `preflight` with the reason, and production is untouched. By reason:
- **Container missing, or several and none running:** the owner runs `pnpm run pipeline rollback --env production --to <last served>`
  (`deploys.tsv` has it), then deploy as usual. CD stays pinned until `pnpm run pipeline cd --unpin production`.
- **`No such image`:** `docker tag <ID from docker inspect -f '{{.Image}}' <container>> hourglass:<sha12>` restores the exact image. If
  the ID is gone, export the commit's project folder with `git archive` and build it with the arguments of `buildImage` (`scripts/lib/deploy/docker.ts`).
- **A docker error or `no answer in 60 s`:** fix docker and deploy again; through CD, add `--retry`.
- **Anything else, or `deploys.tsv` is lost:** tell the owner, change nothing. The backup file names carry the deployed commits.

## Production URL and sessions (CLK-181)
Browsers scope cookies by host name and never by port (RFC 6265 section 8.5). Every environment used to answer on
`localhost` and `127.0.0.1`, so production's session cookie went to every other local server (dev, `pnpm dev`, testing,
previews, other projects) and any of them could overwrite it. Production now has a host name of its own.

- **Production is `http://hourglass.localhost:3200`.** Chrome, Edge and Playwright's browsers resolve `*.localhost` to
  loopback themselves. Node and the macOS system resolver do not, so every script (`waitHealthy`, CD, `pipeline status`,
  `pnpm hg doctor`) dials `127.0.0.1` and only a browser opens the name (`AppTarget.publicUrl` against `url`). Development
  (`localhost:3000`), `pnpm dev` (`localhost:3001`), testing (`localhost:3100`) and previews (`127.0.0.1:33xx`) stay as they were.
- **Where the URL comes from.** `APP_URL` and `BETTER_AUTH_URL` are constants in each app's compose `environment`, which
  outranks `env_file`, so no one edits a production env file to change the host. `scripts/lib/app-urls.ts` (`APP_URLS`) holds the same
  values; `tests/unit/compose-app-urls.test.ts` keeps the two equal. No environment is ever configured under
  `*.hourglass.localhost` (Firefox treats `hourglass.localhost` as a registrable domain, so a sibling name could set
  `Domain=hourglass.localhost` cookies).
- **The host gate** (`src/lib/host-gate.ts`, first thing in `src/proxy.ts`). An environment answers only under its
  configured host, plus that host's loopback twins (`localhost`, `127.0.0.1`, `[::1]`, same port) when it is itself a loopback
  literal. Anything else gets **421 Misdirected Request** with no cookie, which also closes DNS rebinding. On production, a
  `GET` or `HEAD` that arrives on a loopback literal gets a **307** to the name (path and query kept) that also expires the
  legacy cookies on that host; the 307 is temporary on purpose, so a rolled-back image can serve `127.0.0.1:3200` again.
  `GET`/`HEAD /api/health` passes under any `Host`: it is cookie-less and read-only, and container health checks and
  probes reach the app as `127.0.0.1:3000` or `<container>:3000`. A reverse proxy in front must pass the browser's `Host`
  (`proxy_set_header Host $http_host;`) and the app URL must stay the name.
- **The server's own requests** (`src/lib/self-request.ts`). When a server action redirects, Next fetches the target page
  from the address it listens on and sends it with the answer, so the browser keeps its document and the keyboard focus.
  In a container that address is not the configured host, so the server recognises its own request and the host gate lets
  it pass; the login check and the page's own checks still run. It needs no setting, and works within one process: with
  several behind one port a redirect can load the page anew. `tests/e2e/self-request.spec.ts` runs the app that way in CI.
- **Cookie names.** Each environment's session cookie is `hourglass-<APP_ENV>.session_token` (`sessionCookiePrefix` in
  `src/lib/app-origin.ts`, shared by the proxy and better-auth), so a login on dev or testing never replaces another
  environment's cookie.
- **Re-login and stale tabs.** Every customer logs in once on the new URL (the cookie name and host changed). A tab left open
  on `127.0.0.1:3200` at the cutover gets a plain-text 421 ("Misdirected Request") on its next action, because a POST can't
  be redirected: reload the page and it moves to the name.
- **Safari and other apps that use the system resolver can't open `hourglass.localhost`** until the owner adds two lines to
  `/etc/hosts` (`sudo nano /etc/hosts`): `127.0.0.1 hourglass.localhost` and `::1 hourglass.localhost`. Firefox resolves
  `.localhost` natively per Mozilla but is not verified here.
- **Both loopback families.** Chromium dials `[::1]` first for `*.localhost`. app-prod publishes container port 3000 on
  `127.0.0.1:3200` and `[::1]:3200`, and a published port can't be shared, so no other process can take `[::1]:3200` while
  app-prod runs. Before every production deploy and rollback, `assertPortOwned` refuses to go on when anything other than
  Docker's own binding for app-prod holds `[::1]:3200` (ownership comes from `docker inspect`, not the health body, because
  the version in `/api/health` is public and a squatter can echo it). After every swap, rollback and swap-back,
  `waitHealthyAll` requires the new version on both families. `pnpm pipeline status` prints both and flags a foreign
  holder or a version mismatch. `free` is accepted once: the first deploy of CLK-181, while the old container publishes
  IPv4 only.
- **`up` always recreates (`--force-recreate`).** Every app swap runs `docker compose up --detach --no-deps --force-recreate
  <app>`. The tag changes on every deploy anyway; the flag makes the same-commit recovery below recreate app-prod when only
  its env file changed. It still names one service and never a database. So `up` here is not a no-op: expect a new container
  every time, even for the commit that already runs.
- **A holder appears while a swap runs.** The seconds between the old container's stop and the new one's bind are a window in
  which another process can take `127.0.0.1:3200` or `[::1]:3200`. Docker then refuses to start our container and the run ends
  `DEPLOY FAILED <tag> at prod: [::1]:3200 is held by another process (lsof -nP -iTCP:3200 -sTCP:LISTEN)`. The swap-back
  meets the same error, so production stays **down** and the holder answers on that family until it is stopped. Recover:
  `lsof -nP -iTCP:3200 -sTCP:LISTEN`, stop that process, then the owner runs the `--to` command from the log's `!! next:` line, or run the deploy again. CLK-101
  closes the window with Lima's long-lived listeners.
- **Use production in a browser profile of its own.** A malicious local server (an unreviewed preview branch, another
  project's server) can still send a browser to `http://hourglass.localhost:<its port>/`, receive production's cookie there
  and overwrite it: cookies ignore ports and any loopback listener answers any `.localhost` name. Nothing on a shared
  loopback closes that. A dedicated profile that only ever visits production means no one lures it. `pnpm hg` confines its
  browser to one origin.

### Cutover (the owner's, once)
The code merges and deploys to development and testing like any change. Production gets it only when all three hold, and the
orchestrator does not merge a `testing` to `main` release that carries CLK-181 until they do (CD deploys `main` within 60 s of
a merge, so **the merge is the gate**):

- **P-A (CLK-101).** One of: CLK-101 is not cut over and the amendment proposed in its log (2026-12-10) is accepted into its
  plan by a reviewer; or CLK-101 is cut over with that amendment built (`init-env` writes `http://hourglass.localhost:3200`
  and its hostcheck covers both families). Otherwise the release waits: a later CLK-101 cutover without it would lock every
  customer out with a 421.
- **P-B (notice).** The customer notice went out at least one business day before the cutover, with the hosts lines in it.
- **P-C (rotation).** The owner rotated `BETTER_AUTH_SECRET` for production and wrote `ROTATED <before12> -> <after12>` into the
  cutover file, in the same sitting as the merge.

For months the production token was sent to every local port and stays valid server-side for up to 30 days under whatever
name the cookie is presented (the signature covers only the value). Rotating the secret ends every old session; it signs
nothing else, so it loses nothing but sessions. The 307 also expires the legacy cookies on `127.0.0.1` and `localhost` when a
browser returns there.

The release PR body that carries CLK-181 quotes the `ROTATED` line and links P-A's evidence.

**Rotate the secret** in the main checkout's `projects/hourglass` (CD copies env files from there), after the orchestrator
says the release PR is ready and P-A holds:

```
before=$(grep '^BETTER_AUTH_SECRET=' .env.production | shasum -a 256 | cut -c1-12)
perl -pi -e 'BEGIN{chomp($s=qx(openssl rand -hex 32)); die "openssl failed, nothing written\n" unless $s=~/^[0-9a-f]{64}$/} s/^BETTER_AUTH_SECRET=.*/BETTER_AUTH_SECRET=$s/' .env.production
after=$(grep '^BETTER_AUTH_SECRET=' .env.production | shasum -a 256 | cut -c1-12)
[ "$before" != "$after" ] && [ "$(grep -c '^BETTER_AUTH_SECRET=' .env.production)" = 1 ] && echo "ROTATED $before -> $after"
```

The new value never appears in argv or on screen; only the two 12-hex hash prefixes print. If `openssl` fails or returns anything but 64 hex characters, the `perl` step dies before it opens the file: the file is untouched, the command exits non-zero and no `ROTATED` line prints. **`.env.production` is also
db-prod's `env_file`**: the edit changes db-prod's resolved compose config, so a plain `docker compose up -d` would now
recreate production's database. Never run it. The deploy's `up --no-deps --force-recreate app-prod` touches only app-prod.
To see it for yourself, compare `docker compose -f infra/docker-compose.yml config --hash db-prod` before and after: it prints a
hash only. After CLK-101's cutover the secret lives in the runner's env; rotate it there with CLK-101's documented command.

Paste the `ROTATED ...` line into the cutover file and tell the orchestrator. Only then does it merge `testing` to `main`. CD
deploys within 60 s, or run `pnpm run pipeline deploy --env production`. Then check:
- `http://127.0.0.1:3200/login` lands on `http://hourglass.localhost:3200/login`;
- logging in works;
- an old session no longer works (your own browser was logged out);
- `pnpm pipeline status` shows app-prod healthy on `127.0.0.1` and `[::1]` with the same version;
- `pnpm hg doctor --url http://127.0.0.1:3200` reports origin `http://hourglass.localhost:3200`, healthy.

**Don't rotate early.** The new secret takes effect at whichever deploy next recreates app-prod. If a sev-1 hotfix from `main`
deploys between an early rotation and the cutover, users log in again on the old host and mint tokens that are valid after
the cutover and were exposed to every port. Rotate in the same sitting as the merge. If it happened early anyway, rotate
again at the cutover.

**Recovery: rotation missed or late** (the cutover deployed without it, or a hotfix applied it early):
1. Run the rotation now.
2. Recreate app-prod on the same commit: `pnpm run pipeline deploy --env production` from the clean `main` tip. CD makes one attempt per
   commit, so it won't redo it. The image is reused; backup and rehearsal run again, which is harmless. `--force-recreate`
   recreates app-prod although only the env file changed.
3. Check that `docker inspect -f '{{.State.StartedAt}}' clockify-app-prod-1` is later than the rotation, and that an old
   session is refused.
4. Log it in the cutover file.

Until then, tokens issued before the cutover stay valid, and everyone logs in once more.

**Customer notice (sent at least one business day before the cutover):**
> Hourglass moves to **http://hourglass.localhost:3200** on <date, time>. You'll be signed out once and asked to log in again
> there. Old links to 127.0.0.1:3200 or localhost:3200 forward automatically. Your data doesn't change. Chrome and Edge open
> the new address directly. Firefox should work too, but we haven't checked it yet. **Safari:** before that time, add these
> two lines to `/etc/hosts` (`sudo nano /etc/hosts`): `127.0.0.1 hourglass.localhost` and `::1 hourglass.localhost`. If you
> have Hourglass open at the switch, reload the page once. An action in a tab left open from before shows "Misdirected
> Request" until you reload.

**Irreversible:** the forced re-login, and the secret rotation (the old secret is discarded on purpose; nobody keeps a backup).

### Rolling back across CLK-181
`pnpm run pipeline rollback --env production` uses the compose file of the checkout that runs it (the new one) with the old image, so the old
image runs with `APP_URL` = `hourglass.localhost:3200`, the new secret and both port bindings. It has no gate and no 307: it
serves under any `Host`.
- **Users on the name stay isolated.** Their cookie is `hourglass.session_token`, host-only on `hourglass.localhost`. They log in
  once more, because the cookie name differs.
- **Users who open `127.0.0.1:3200` or `localhost:3200` leak again.** The old image serves them directly, and their login sets
  `hourglass.session_token` on `127.0.0.1`/`localhost`, which every local port receives, until the roll-forward.
- **Logins under any `Host` are accepted again, DNS-rebinding names included.** Our actions call `auth.api.signInEmail({ headers })`
  with no `request`, and better-auth skips its origin check then.
- So a rollback across CLK-181 brings back the cross-port leak for literal-host users and DNS rebinding for its whole duration.
  Keep using the name meanwhile. `assertPortOwned` and `waitHealthyAll` run on both families, and the rollback smoke (the new
  spec, opened at `publicUrl`) passes on an old image.
- **Rolling forward after such a rollback is a cutover again**: the same preconditions apply, with the rotation (P-C) in the
  same sitting, because tokens minted on literal hosts during the rollback were exposed to every port.
- **Never roll back from a checkout older than this change** (the old compose file): full old behavior, the leak returns. The
  same goes for reverting CLK-181 with a revert PR after it deployed. Sessions are still invalid until re-login (rotated secret).

## Memory guards (CLK-68)
One Docker VM serves every environment. A VM-wide OOM kills the process with the highest `oom_badness` (memory used +
`oom_score_adj`); `mem_reservation` (cgroup `memory.low`) does not stop the OOM killer from choosing the container.
- **Production**: app-prod `oom_score_adj` -500 and a `mem_reservation` at its next swap, **no `mem_limit`** (a cap would
  cause the kill this prevents). db-prod has no protection yet: its compose block is unchanged (a plain `up -d` can't
  recreate it), and CLK-101's cutover to its own Docker daemon creates it with 512m / -900 / 60 s and the log rotation
  ("Logs").
- **Development and testing**: `mem_limit` (swap = 2 x) on db-dev, db-test, app-dev, app-test. The apps get it at their
  next deploy; db-dev and db-test live (`docker update`, never a restart; skipped, with "NOT updated" in the log and the deploy going on, when the container uses over 80 % of the new limit or docker can't be read). Too low (OOM kills in `docker logs`)? Run
  `docker update --memory <bigger> --memory-swap <2x> <container>`, then fix compose in a PR. `docker update` can't set
  log options or the stop timeout: those need "Recreate a development or testing database" below.
- Values: 2 x the measured peak, with floors (`pnpm mem sample --seconds N`). `pnpm mem check`: every running service
  matches compose (exit 1 on a mismatch; db-dev/db-test recreate-only fields are a note). `pnpm mem probe <container>`: `victim=B` (exit 0) means it is protected.

## CI slots (CLK-92)
`pnpm pipeline ci` takes one of N machine-wide slots before it starts, so a third parallel run waits instead of starving
the Docker VM (6-8 parallel runs once drove host load to about 20 and exhausted db-test's connections).
- **What a slot is**: a Postgres session advisory lock `ci-slot-<k>` (k = 0..N-1) on the testing server, taken through
  `acquireLock` and held for the whole run (`scripts/lib/ci-slots.ts`). Postgres frees it when the holder's session ends, so a
  crash leaves nothing stale. The slot is taken before the run's clock starts, so waiting is not counted as run time.
- **The line (CLK-166)**: waiters are served first come, first served, with a priority lane. Each waiting run writes one
  ticket file `<class>-<ms, 15 digits>-<pid>` (content: pid, host, branch, sha) into
  `<main checkout>/projects/hourglass/.ai-setup/.state/ci-queue/` (gitignored, shared by every worktree). The class comes from
  `CI_PRIORITY`: `release` = 0, `base-round` = 1, unset or `normal` = 2; any other value is refused before the run queues.
  Plain string order of the names is the service order, so a `release` run jumps ahead of every waiting normal run, and a
  later `release` run waits behind an earlier one. **Nothing preempts a holder**: a priority run still waits for a slot to
  free. Use `CI_PRIORITY=release pnpm pipeline ci` for a release PR head or a hotfix and `CI_PRIORITY=base-round pnpm pipeline ci`
  for the orchestrator's base round before a merge.
  Only the run at the front of the line tries the locks (the advisory locks stay the real mutex), so a waiter holds no
  connection and costs no `pg_stat_activity` slot. The holder deletes its ticket the moment it has the slot, and on exit or
  SIGINT/SIGTERM/SIGHUP. A ticket whose pid is dead (same host) is deleted by the next run that looks, so a crashed waiter
  cannot block the line; a ticket from another host expires after 24 h. A waiter whose ticket was deleted writes it again with
  its original arrival time.
- **Waiting**: a run behind others logs `waiting for a CI slot, queue position N of M (class): runs ahead of you hold or wait for the slots, next ahead: pid P (branch)`;
  the run at the front logs `waiting for a CI slot, queue position 1 of M (class): all N busy, held by pid@host since <time>`.
  Both print again every 60 s and whenever the position changes; the front run polls with a jittered backoff (2 s, x1.5, up to 10 s),
  and a run takes over at most one backoff after the run ahead of it holds a slot. There is no maximum wait: the front run names a hung holder in the log, a run behind it its queue position and the next run ahead of it (pid and branch).
  **A live process that holds a ticket but never tries (hung before it polls) blocks the line behind it**: kill that pid
  or `rm` its file in `ci-queue/`. Holders:
  `select pid, application_name, backend_start from pg_stat_activity where application_name like 'hglock ci-slot-%'`;
  the line: `ls <main checkout>/projects/hourglass/.ai-setup/.state/ci-queue/`.
- **Ending**: a slot ends when its process ends, or when its db-test connection closes (a network drop, `pg_terminate_backend`): the run then continues without a slot and a waiting run can start, so two runs overlap until the first finishes. Losing a slot never fails or stops a run. A run stopped by a signal writes no CI record, so it cannot overwrite an earlier green record for the same commit. SIGINT/SIGTERM/SIGHUP first kill every stage's process group (SIGTERM,
  SIGKILL after 30 s), then release the slot. A SIGKILLed pipeline frees its slot at once, but its stage group runs to the end of
  its stage (N + 1 runs for a few minutes). Slots never take or wait on the `deploy` lock, and a running deploy does not pause CI.
- **N** is, in order: the valve file `<main checkout>/projects/hourglass/.ai-setup/.state/ci-slots` (one integer 1..16,
  gitignored, so it never dirties a tracked file and a manual deploy from the main checkout is not refused); else the running
  worktree's committed `.ai-setup/config.json` `ciSlots` (no branch sets it); else **1**. Raise it for a day with
  `echo 2 > <main checkout>/projects/hourglass/.ai-setup/.state/ci-slots`, undo it by deleting the file. A value that is not an
  integer 1..16, or an unreadable file, throws and names the file. `vitest.config.ts` reads N for its worker cap, so **a bad
  valve file breaks every vitest run in every worktree** (fail closed). Fix or delete the file.
- **Workers**: under `CI=1` (`pnpm pipeline ci` sets it for every stage, CD for its commands, the deploy tests a deploy runs inline for
  theirs) vitest runs `ciWorkers()` =
  `max(2, min(cores - 1, floor(cores / N)))` workers, which at N = 1 is vitest's own default (9 on a 10-core host). Every
  other run, the stop gate and direct `pnpm test:*` included, gets 2 (CLK-243). `CI_WORKERS=<n>`, 1 to the core count,
  overrides both; any other value fails the run.
- **Transition**: a run from a branch that predates CLK-166 polls the locks without joining the line and can still cut in until its branch merges `dev`. Only runs of the new code are ordered.
- **Not gated**: direct `pnpm test:integration` / `test:e2e` / `pnpm pipeline preview` runs (CLK-111), QA's CI on the `testing`
  branch until a release carries this code, and branches that predate it until they merge `dev`.
- **Held during a CI** (CLK-275): in agent shells that carry the load-gate preload, vitest beyond one unit file, Playwright and
  `next build` (so `pnpm pipeline preview` too) exit 75 while a `scripts/pipeline.ts ci` or `deploy` process has a stage
  running. `"$AI_SETUP_ROOT/bin/ai-load-gate" --wait` waits up to 9 minutes for two clear polls 20 s apart. The process table is
  the lock, so a queued or killed CI holds nothing. A hung CI holds until you stop it, or create
  `~/.local/state/ai-setup/load-gate/disabled` (turns the load limit off too).

### Connection budget at `max_connections` 100
The owner is a superuser, so its sessions can use all 100. CI and preview servers connect as a run role (CLK-85), which cannot
take the 3 connections Postgres reserves for superusers: they are refused at 97.
`ciSlots` must satisfy `ciSlots <= max(1, floor((100 - fixedOthers) / runPeak))` (`scripts/lib/ci-slots.test.ts`, name carries the margin).
`fixedOthers` = app-test pool 10 + cd loop 1 + idle MCP sessions 9 + the slot lock 1 = 21.

**Test pools are capped (CLK-127).** `vitest.config.ts` gives every integration worker `DB_POOL_MAX=3` (`scripts/lib/test-pools.ts`);
`poolMax()` in `src/db/client.ts` reads it and defaults to 10, so production, which never sets it, is unchanged. A value outside 1..10 throws.
Why 3: a test awaits its queries in turn, so one file rarely holds more than a few; the one test that needs many
(`login-ceiling`, 150 concurrent attempts) passed 3 of 3 alone and in the full runs. The e2e/preview server is **not** capped: a cap of 4 was
tried and left its peak at 10-11 own connections while the median wall time grew 15 %. Not capped either: the CI stand-in app container
of the deploy regression (a `scripts/lib/deploy` change, a risk path: its pool is still 10, held while the deploy tests run).

**Sampler**: `pnpm tsx scripts/sample-connections.ts --hz 10 --out run.tsv -- pnpm test:integration` runs the command and polls
`pg_stat_activity` (client backends, minus its own session) at 10 Hz. It prints the baseline (median of 5 samples before the start),
the peak total, the peak **own** (connections on a throwaway database whose owner pid is the command or a descendant) and the peak
**foreign** (other runs' throwaway databases). A box with other builders running makes `total - baseline` meaningless, so the run's
peak is `max(total - foreign) - 20` (the fixed sources without the slot lock): an upper bound, since it also counts unattributed
admin sessions of other runs.

**Measured, CLK-127, 2026-12-09**, slot worktrees at origin/dev 9ea4a29 ("before") and with the cap ("after"), 3 full runs each, 10 Hz,
host load average 7-11 (6-8 other builder runs overlapping, so foreign 13-36):

| stage | | peak own | `max(total - foreign) - 20` | total - baseline (overlap included) | wall, median of 3 |
|---|---|---|---|---|---|
| test:integration | before | 32, 34, 29 | 27, 30, 30 | 44, 31, 33 | 320 s (one run failed the `login-ceiling` 1 s `waitFor` under load: 90 of 100 reached) |
| test:integration | after | 19, 14, 15 | 19, 19, 23 | 51, 49, 35 | 317 s (-1 %) |
| test:e2e | before (no cap) | 11, 11, 11 | not used: the fixed part was below 20 | 11, 17, 15 | 75 s |
| test:e2e | server cap 4 (rejected) | 10, 11, 11 | not used | 10, 30, 20 | 86 s (+15 %) |

So **`MEASURED.runPeak` is 23** (the largest after-cap `max(total - foreign) - 20`; it agrees with the peak own 19 plus up to 4 admin sessions of the run), down from 30 by the same method before; the earlier 44 was a
`total - baseline` that counted whatever else was running. Own peak fell from 29-34 to 14-19. Other stages measured in CLK-92 (build 11,
e2e 18, visual 16) are below it. **Steady-state margin at N = 1: 100 - 21 - 23 = 56; at N = 2: 100 - 21 - 46 = 33; the limit is 3** (3 x 23 + 21 = 90).

Sources against the 100 (peaks, not sums of everything at once):
- each slotted CI run: 23 (integration); one slot lock 1 (included in `fixedOthers`)
- app-test 10, cd loop 1, idle MCP db-test sessions 9 (`fixedOthers` with the slot lock: 21)
- one deploy (`deploy` lock exclusive): up to **30**, the regression (step 1b: up to 29 of its own by code, then the lock) and not the rehearsal (about 25) is its peak, because the two never overlap. CLK-102's proof run measured 13 to 24 over the baseline for the regression and 10 to 12 on its own `ci_*` database. A rollback holds the lock connection and one more, about 2
- one deploy or rollback (`deploy` lock exclusive): CLK-102 measured +13 to +24 over the baseline for the deploy regression, up to about 25 for a real deploy
- ungated and not counted by slots: a second CI-shaped run (an old branch, QA's CI on `testing`, a direct `pnpm test:integration`) up to
  about 23 each, `pnpm pipeline preview` up to 11 each, `pnpm prove:error-log` up to 12

At N = 2 two integration peaks, app-test, cd and idle MCP are 67 of 100 and a deploy at the same moment still fits (67 + 25 = 92). A deploy plus an ungated
CI-shaped run on top of two slots does not (115). N = 3 fits the test's limit (90) but leaves no room for a deploy (115).
The committed `ciSlots` stays 1; the measurement allows **2**, set for a day through the valve file (`echo 2 > .../.ai-setup/.state/ci-slots`).

### When db-test refuses a connection (`53300 too many clients`)
- A CI stage that is refused fails; rerun it.
- A CD deploy that is refused records `failed`, and CD holds that commit until a new commit lands or `pnpm run pipeline cd --once --retry`.
- A manual deploy refused before production changed nothing in production: every new db-test connection comes before the `prod` step.
- A rollback can be refused at its lock connection during a peak, with nothing changed: rerun it.

## The cd loop keeps its lock (CLK-233)
`pnpm pipeline cd` retakes the `cd` lock when it loses it (see `docs/deploy.md`), so :3000 keeps converging to the `dev` tip
without anyone restarting it. **The restart-on-exit wrapper is removed:** the loop no longer exits on a lost lock, a slow lock
check or a network failure. Exit 75 now means another live cd loop holds the lock, and the message names it. launchd
`KeepAlive` (`pnpm pipeline cd:install`) stays only as crash cover.
- **Run it from clean code.** The loop runs the checkout it was started from. After a change to `scripts/lib/cd` or `lock.ts`
  merges into `dev`, restart the loop from code that contains it; a loop started earlier keeps its old behavior.
- **Prove it by hand**, with the real lock: `select pg_terminate_backend(pid) from pg_stat_activity where application_name like
  'hglock cd loop pid=<pid>@%'` on the testing server. The log shows `cd lock lost: ... (connection-closed); retaking with
  backoff`, then `cd lock retaken after 1 try; running a pass now` within about 1 s.
- **Who holds it**: `select pid, application_name, backend_start from pg_stat_activity where application_name like 'hglock cd %'`.

## Deploy tests (CLK-246)
The Docker deploy tests are their own vitest project, `integration-deploy` (`pnpm test:integration:deploy`, CI stage
after `test:integration`). `pnpm test:integration` leaves those files out. The stage fails, rather than letting the
tests skip, when Docker, `node:24-alpine` or an earlier commit's app image is missing. The lock that runs the two heavy files one
after the other (CLK-66) is unchanged.
- **Per-PR CI** runs them by the first matching rule: `--deploy-tests always`; `CI_PRIORITY=release`; uncommitted
  changes; no merge base with `origin/dev`; an empty diff (a branch tip or release head); a changed path under
  `DEPLOY_PATHS` (`scripts/lib/deploy-test-paths.ts`). Otherwise it prints
  `deploy tests: skipped (no deploy paths changed)`. No flag or variable forces a skip. The CI record holds `tree`,
  `deployTests` (`ran` or `skipped`), `deployTestsReason` and `deployTestsBase`.
- **Every deploy** (`deploy`, `deploy-testing`, `--allow-branch`; not `rollback`) reuses a green, clean record with
  `deployTests: "ran"` and the same git tree as the commit being deployed, so a `--merge` release commit is covered by
  the CI of the head that was merged. Without one it runs the chain first (about 7 min, in a `release`-class CI slot,
  log in `.ai-setup/runs/deploy-tests/`) and refuses on red with nothing changed. CD's cycle waits meanwhile, so run
  the release CI before promoting.
- **Nightly**: `pnpm run pipeline nightly`, started at 03:17 (or on wake) by the launchd agent
  `dev.hourglass.nightly`, separate from the cd loop. It runs the full CI with the deploy tests forced on the
  `origin/dev` tip, appends to `.ai-setup/runs/nightly/nightly.tsv`, and on red notifies and files a `nightly`
  complaint (one per commit). A night that cannot take the `nightly` lock (db-test down) or loses it is red at
  stage `lock` with sha `unknown`, and a lost lock kills the running CI. Install: `pnpm run pipeline nightly:install` from the main checkout. Remove:
  `pnpm run pipeline nightly:uninstall`.

## Restore (a human decision, never automatic)
Only for data loss or corruption. Stop writes first (`docker compose -f infra/docker-compose.yml stop app-prod`), then:

    docker compose -f infra/docker-compose.yml exec -T db-prod \
      sh -c 'pg_restore --clean --if-exists --no-owner -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
      < .ai-setup/backups/prod-<time>-<sha>.dump

**A restore brings deleted people and workspaces back (CLK-447).** Before it, save from the running database the ids of the
deleted people and every workspace with its date; ids only, no names:

    docker compose -f infra/docker-compose.yml exec -T db-prod sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At' <<'SQL'
    select 'person', id, deleted_at from "user" where deleted_at is not null;
    select 'workspace', id, purge_at from workspaces;
    SQL

After it, and before `app-prod` starts: delete each saved person again whose `deleted_at` is null, and give a date again to
each workspace that had one in the list or is missing from it. A workspace with a date in the backup and none in the list was
restored since (CLK-446): take its date away, or the purge removes a workspace that people use. There is no script for it yet, so write the statements down
and have them reviewed first. A missing workspace can also be one that the accident took: give it a date only
when you know it was deleted. If the running database can't be read, the `account_deleted`, `workspace_deleted` and
`workspace_purge` log lines are all there is, and they reach back only to the last release. A later `workspace_restored` line
of the same id means that it stays.

The dump carries the app role's grants, so on a server that has no `hourglass_app` add `--no-privileges`; the next deploy
grants them again.

Then start `app-prod` and check `pnpm pipeline status`. A failed deploy prints this command with the right file.

## Logs

Read them with `docker logs clockify-app-prod-1` (`app-test`, `app-dev` likewise). Every line the app prints is one JSON
object; the app containers keep 5 files of 10 MB each (`json-file`, set in `infra/docker-compose*.yml`; a deploy recreates
the container with it). `db-dev` and `db-test` have the same setting, and their containers get it at the recreate below,
never from a deploy. `db-prod` keeps Docker's default, which has no limit, until CLK-101's cutover.

Messages are deliberately absent. drizzle-orm's error message lists every bound value and Postgres messages quote the
offending input, so a customer's text can sit in any message. A line carries only an allowlist: the digest, the route
pattern (never the concrete path, which has query strings and invite tokens), the user and workspace IDs, the error's
constructor name (minified in production builds), the Postgres SQLSTATE with constraint and table names, and up to 8
stack frames. To debug: find the line by the digest the user was shown, read `pgCode` and the frames, then reproduce.
Lines are at most 4 KiB. Nothing from the request (body, headers, cookies) is logged.

```json
{"level":"error","evt":"request_error","time":"<ISO>","digest":"<string|null>","method":"POST","route":"/(app)/clients","routeType":"action","renderSource":null,"userId":"<id|null>","workspaceId":"<id|null>","idsError":null,"error":{"name":"…","pgCode":"42P01","pgConstraint":null,"pgTable":null,"frames":["at …"]},"app":{"version":"<GIT_SHA>","env":"<APP_ENV>"}}
{"level":"warn","evt":"console","time":"…","msg":"<redacted text|null>","error":{…}|null,"app":{…}}
{"level":"error","evt":"uncaught","time":"…","error":{…},"app":{…}}
{"level":"warn","evt":"sign_in_off","time":"…","part":"confirmEmail","missing":["EMAIL_TRANSPORT"],"app":{…}}
{"level":"info","evt":"tombstone_purge","time":"…","deleted":0,"batches":1,"more":false,"skipped":null,"ms":4,"error":null,"app":{…}}
{"level":"info","evt":"workspace_deleted","time":"…","workspaceId":"<id>","app":{…}}
{"level":"info","evt":"workspace_restored","time":"…","workspaceId":"<id>","app":{…}}
{"level":"info","evt":"workspace_purge","time":"…","workspaceId":"<id|null>","deleted":1204,"done":true,"ms":310,"error":null,"app":{…}}
{"level":"error","evt":"workspace_purge_overdue","time":"…","overdue":1,"workspaceId":"<id>","app":{…}}
{"level":"info","evt":"email_sent","time":"…","id":"<id|null>","kind":"reset-password","attempts":1,"code":null,"ms":182,"app":{…}}
{"level":"error","evt":"email_tick","time":"…","error":{…},"app":{…}}
{"level":"info","evt":"account_deleted","time":"…","userId":"<id>","app":{…}}
{"level":"info","evt":"billing_synced","time":"…","provider":"stripe","eventId":"<id|null>","subscriptionId":"<id|null>","workspaceId":"<id|null>","status":"active","attempts":1,"code":null,"step":null,"count":null,"ms":210,"app":{…}}
```

- `request_error`: one per server error, from `onRequestError` (`src/instrumentation.ts`). `idsError` is `timeout` or
  `failed` when the session lookup could not name the user (the IDs are then null). The same `digest` is what the error
  boundary (`src/app/(app)/error.tsx`, `src/app/error.tsx`, `global-error.tsx`, all through `ErrorBoundaryView`) shows the user as the reference. An error Next reports twice with
  one digest within 60 s is written once, so identical failures in a burst are one line.
- `console`: everything libraries and Next print through `console.*`, redacted (first line, emails, URLs, tokens and
  secret environment values replaced). An error that has a `request_error` line is not repeated here.
- `uncaught`: a crash. Node may still print its own raw trace before it exits (follow-up).
- `sign_in_off` (CLK-468): at boot, one line for each part of signing in that the product has and this environment has no
  settings for, with the names of the settings. See "Sign-in methods" below.
- `tombstone_purge` (CLK-144): one line per tick of the scheduled purge of expired undo tombstones, counts only (`deleted`,
  `batches`, `more`, `skipped`, `ms`) plus a sanitized `error`. It is written at boot (one line per process), when a tick
  deleted rows or left more behind, and on every failure (`warn` for a lock timeout, `error` otherwise). Ticks that find
  nothing are silent. See "Tombstone purge" below.
- `workspace_purge` (CLK-444): one line per run of the workspace purge that removed rows or failed (`warn` for a lock timeout,
  `error` otherwise): the workspace's id, `deleted`, `done`, `ms` and a sanitized `error`. See "Workspace purge" below.
- `workspace_deleted` (CLK-445): the owner deleted a workspace. Its id and the time, not who or its name. Its data goes 14
  days after this line. After a restore from a backup these lines say what to delete again (see "Restore").
- `workspace_restored` (CLK-446): the owner restored it before its date. The id and the time, as above.
- `workspace_purge_overdue` (CLK-445): **the alert**. `overdue` workspaces are still there more than 2 hours after their
  date; `workspaceId` is the one that waits longest. Written when the count changes. See "Workspace purge" below.
- `email_sent` (info), `email_retry` and `email_limited` (warn), `email_failed` (error) (CLK-452): one line per thing that happened
  to a message: its row id, kind, `attempts`, a `code` of ours and `ms`. Never an address, a link or a word of the message.
  `email_status`: the transport, `failedLastDay` and `waitingSeconds`, when they change and at least once an hour.
  `email_tick`: a round of the email worker failed as a whole, at most one line a minute. See "Email" below.
- `account_deleted` (CLK-447): one line once a person's account is deleted, with their random id and nothing else about them.
- `billing_*` (CLK-457): ids, counts and our own words. Never an amount, a customer, an address or the provider's text. See
  "Events from the payment provider" below for what each one means.
- `src/lib/error-log.ts` owns the format. `pnpm prove:error-log` forces errors on a rehearsal copy and checks them in
  `docker logs`; `tests/e2e/error-logging.spec.ts` does the same in CI. Neither ever forces an error on app-test or app-prod.

### Production's database container (CLK-101)
**`db-prod` is never recreated in place, and never by a deploy.** Its log has no limit until CLK-101's cutover, which
creates a new container with the limit on production's own Docker daemon. **When:** on the day the owner picks, as a step
of that release (`human-required/open/20261206-1825-prod-docker-daemon-cutover.md`). **How long:** announced as up to 10
minutes, about 2 expected. **Back:** CLK-101's `cutover.sh` (not in the repository yet) rolls back by itself when a check
fails; `cutover.sh reverse` moves every row back until Phase 3, seven days later (it refuses once a deploy has removed a
column). If CLK-101 is given up, CLK-98's attended command (not built yet) is the other way, and this paragraph changes
with it.

### Recreate a development or testing database (CLK-481)
Docker sets log options and the stop timeout when it creates a container. Run this by hand, once for `db-dev`, then once
for `db-test`, after the compose change is on `dev`. `<db>` is the one service; **always name it**, because `db-prod` is
in the same file. `<main>` is the main checkout, whose env files are used where they are (no copy, nothing printed).
`<slot>` is a clean checkout of the `dev` tip. Expected: 10 to 30 seconds without that database, 60 at most; development
(:3000) or testing (:3100) shows errors meanwhile, customers notice nothing.

1. **Before.** `docker inspect -f '{{.Image}}' clockify-<db>-1` equals
   `docker image inspect -f '{{.Id}}' postgres:18-alpine`. If not, stop: this would also be a Postgres update.
2. **Quiet.** For both databases, pause the cd loop: a development deploy that meets `db-dev` going down fails, and cd
   doesn't try a failed commit again. `pnpm pipeline status` shows a live loop on its `cd:` line. `pnpm pipeline cd:uninstall`
   stops only the launchd agent. A loop that a shell wrapper keeps alive: read its pid in `.ai-setup/runs/cd/cd-live.json`, find
   the wrapper with `ps -o pid,ppid,command`, stop the wrapper first and then the loop (SIGINT), between two passes, and check
   that both are gone. For `db-test` also: no deploy, no CI, no preview. Tell the other agents first, wait until
   `"$AI_SETUP_ROOT/bin/ai-load-gate" --wait -- true` passes, and check that this prints nothing:
   ```sh
   docker exec clockify-db-test-1 sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "select application_name from pg_stat_activity where application_name like '\''hglock %'\''"'
   ```
3. **Look.** Run the command of step 4 with `--dry-run` after `up`. Its container lines name `clockify-<db>-1` only (also
   under a temporary name, `<12 hex>_clockify-<db>-1`). A warning about stopped orphan containers (`clockify-mcp-*`,
   `clockify-pgmcp-*`) is expected. **Never follow its hint to add `--remove-orphans`, and never add `-y`.** Stop if a
   container line names another container, if a network or volume line appears, or if it asks to recreate a volume.
4. **Do.**
   ```sh
   docker compose --project-directory <main>/projects/hourglass/infra \
     -f <slot>/projects/hourglass/infra/docker-compose.yml -f <slot>/projects/hourglass/infra/docker-compose.app-dev.yml \
     up --detach --no-deps --pull never --timeout 60 --wait <db>
   ```
   Both files, because with the first alone the running `app-dev` counts as an orphan. `--timeout 60` matters: a container made before CLK-68 has a stop timeout of 1 s, which can cut Postgres off while it
   shuts down.
5. **After.** `docker inspect -f '{{json .HostConfig.LogConfig}} {{.Config.StopTimeout}}' clockify-<db>-1` prints
   `json-file` with `max-size` 10m and `max-file` 5, and 60. `docker inspect -f '{{range .Mounts}}{{.Name}}{{end}}' clockify-<db>-1`
   prints `clockify_<db>`. `docker logs clockify-<db>-1` has no "not properly shut down". In `pnpm mem check`, run in
   `<slot>/projects/hourglass`, the lines of `db-dev` and `db-test` say `ok`; `app-prod` can be a MISMATCH until its next
   production deploy, so don't expect exit 0. :3000 (for `db-test`, :3100) answers `/api/health`. Start the same cd loop
   again, check the `cd:` line of `pnpm pipeline status`, and note the result in the ticket.

**Back:** revert the commit and do the same steps again (also when `--wait` fails). The data is in the volume either way,
and the old container's log goes with the old container.

## Tombstone purge (CLK-144)

Deleting a time entry keeps its row in `time_entry_tombstones` for the 60 s undo window, description included. The app
process purges expired rows in every workspace: `src/instrumentation.ts` starts `src/server/tombstone-purge.ts` once per
process (about 1 s after boot, then every 60 s). It runs as the app role, which has SELECT, INSERT and DELETE on the table
and no UPDATE, so it takes no row locks (`FOR UPDATE` and `SKIP LOCKED` need UPDATE). Each tick deletes up to 10 batches of
500 rows, oldest first. A batch is its own short transaction with `lock_timeout` 500 ms and an advisory lock, so two app
processes on one database take turns and a locked row is retried on the next tick instead of waited for.

- **Bound**: an expired tombstone is gone within `RETENTION_BOUND_MS` (5 min) of `expires_at` while the app runs. The worst
  case is 3 failed ticks plus one more interval (240 s), the 20 s tick budget and the 15 s statement timeout: 275 s. While the
  app is down nothing is purged, and the boot tick clears what expired meanwhile. A backlog above 5,000 rows per tick drains at
  5,000 rows per minute and can outlive the bound; the health field below shows it.
- **Observe**: `GET /api/health` carries `tombstonePurge.lastDrainedAt`, the end of the last tick that left no expired row
  behind (a tick that hit its cap, or skipped because another process held the lock, does not count). `pnpm pipeline status`
  prints it as `purge=<n>s ago`, `purge=STALE <n>s` past the bound, `purge=never` before the first drained tick, or `purge=?`
  for an image that predates the field. It never changes the HTTP status, so a stale purge can't fail a deploy health wait.
  The log line is `tombstone_purge` (see "Logs").
- **Not covered**: nothing alerts on `purge=STALE` yet, and a future row-level-security policy (CLK-105) must let this DELETE
  see every workspace's rows.

## Workspace purge (CLK-444)

A workspace with a `purge_at` is deleted: nobody sees it from that moment, and once the date has passed the app removes its
rows and then the workspace itself. **This can't be undone.** After it, only the backups hold the rows. The owner sets the
date in Settings, "Delete workspace": 14 days ahead (`WORKSPACE_GRACE_DAYS` in `src/server/workspace-deletion.ts`, CLK-445).
Deleting an account sets it too, a minute ahead, for the workspaces that person owned alone (CLK-447).

- **Schedule**: `src/server/workspace-purge.ts` runs after the tombstone purge in the same 60 s tick and can't fail it. One
  workspace per tick, the longest due first, for at most 10 s (a batch that has started finishes). When one fails, the run
  goes on with the next due workspace in the time that is left. A large workspace takes several ticks, with a line for each;
  the last has `"done":true`. `deleted` counts the workspace's row and leaves out rows that went by a cascade. The tick's
  `tombstone_purge` line is written after it, so that line's `ms` includes both.
- **Order**: the members and invites go first, then the data, children before parents. So a version that does not know
  `purge_at` can't open a workspace that is partly removed.
- **What stays**: people and their logins, who belong to no one workspace (`docs/security.md`, "Deleting an account"), and
  `email_outbox`. A message there has no workspace, its text is deleted once it is sent or given up, and its row goes after
  30 days. Also a workspace's rows in `billing_subscriptions`, without the workspace: ids, a status, amounts and dates,
  because somebody is charged until the provider has stopped.
- **Batches**: 500 rows (50 projects) in one short transaction each, with `lock_timeout` 500 ms and an advisory lock of its
  own. Every batch reads the date again, so a workspace whose date is taken away or put off keeps what is left from then on.
- **To stop it** for one workspace, its owner restores it on the profile, or on the page to create a workspace (CLK-446).
  Without an owner (the account was deleted) nobody can, and it goes on its date. By hand: take its date away
  (`purge_at = null`) before the date passes. What was removed stays
  removed, and its members are the first to go.
- **If it fails**: the line is an `error` with the workspace's id, the SQLSTATE and the table or constraint, and the next tick
  tries the same workspace again. Workspaces due after it are not held up, unless the failure itself takes the whole 10 s,
  such as a statement cut off at 15 s: then they wait too, and the alert counts them.
- **The alert**: after every run the app counts the workspaces that are still there more than 2 hours after their date. It
  looks at what is left, not at how a run ended, so a purge that is cut off or held up counts as well. Above zero it writes
  `workspace_purge_overdue`, `GET /api/health` has the count in `workspacePurge.overdue` (`null` when not known; the HTTP
  status never changes), and `pnpm pipeline status` prints `workspace-purge=OVERDUE <n>`. The `pnpm pipeline cd` loop reads
  it from all three environments on each pass and notifies the team once per environment. Without that loop nobody is
  notified. To fix it, read the `workspace_purge` lines of that id: the SQLSTATE and the constraint name what is in the way.
- **After a rollback** to a version that does not know `purge_at`, a hidden workspace is visible again until the next deploy,
  and nothing is purged. One whose removal had started stays out of reach: its members are gone.
- **Queued email**: a message about a workspace that was queued before its deletion is still sent, at most 24 hours later.
  Nothing in the app queues one today. It gives no access, because its invite link no longer works. The first feature that
  emails about a workspace decides whether to drop such messages: that needs the workspace's id on the message.
- **Not covered**: a future row-level-security policy (CLK-105) must let the purge work on the workspace it removes.

## Email (CLK-452)

The email module (`src/server/email/`) sends through one HTTP provider. **It is off until the settings below are set**, and agents never turn it on
for production: that is the owner's step. app-dev, app-test, e2e runs and previews use the local mailbox (below). The app reads the
settings when it starts, in `src/server/mailer.ts`. One that is missing, wrong or not allowed stops the start, and the log names it.

| setting in `.env.<env>` | meaning |
|---|---|
| `EMAIL_TRANSPORT` | empty or unset: off. `http`: a provider. `mailbox`: a local mailbox for tests, never in production. |
| `EMAIL_FROM` | `mail@example.com` or `Name <mail@example.com>`, on a domain the provider has verified. A name with one of `( ) < > [ ] : ; @ \ , . "` goes in double quotes, with the whole value in single quotes in the file: `EMAIL_FROM='"Acme, Inc." <mail@example.com>'`. Invisible characters are refused. |
| `EMAIL_HTTP_URL` | the provider's send endpoint, `https://` only. For Resend: `https://api.resend.com/emails` |
| `EMAIL_HTTP_KEY` | the provider's API key. A key that may only send is enough. |

The sender speaks the shape of [Resend's "send email" call](https://resend.com/docs/api-reference/emails/send-email): one
POST with a bearer key and an `Idempotency-Key`. It never follows a redirect, and it never stores the provider's words:
of a refusal it reads the status, of a success the message id.

**Turn it on (owner):** create the provider account and a send-only key, add the provider's DNS records for the sending
domain, turn its **open and click tracking off** (tracking rewrites the links in a message), put the four settings in
`.env.<env>`, check them, then deploy.

**Check the settings:** `pnpm email:check --env <env> --to <your own address>` sends one message with the settings in that
file, from this checkout, and prints no setting (only a usage error repeats what you typed). **Agents never run it against
production**: like turning email on, that is the owner's step. It exits 0 when the provider accepted the message (check that
it arrives), 1 when it did not say so, 2 when the command was wrong. The settings it names when it refuses are the ones to fix.
After `timeout`, `network`, `bad-answer` or an `http-5xx` the message may have been sent: look for it before you run the check again,
because every run sends a new one.

| code | what to look at |
|---|---|
| `http-401`, `http-403` | the key, or a sending domain that is not verified |
| `http-400`, `http-413`, `http-422` | the provider refuses the message itself, most often `EMAIL_FROM`. Not tried again. |
| `http-429` | the provider's rate limit or quota |
| other `http-<status>` | `EMAIL_HTTP_URL`, or a fault at the provider |
| `network` | the address can't be reached, the connection broke, or it answers with a redirect |
| `timeout` | no answer within 10 s |
| `bad-answer` | a success status without a message id, or with more than 64 KB: `EMAIL_HTTP_URL` is probably not the send endpoint |

**Turn it off:** remove `EMAIL_TRANSPORT` from `.env.<env>` and deploy. What waits then is not sent, and fails at its expiry date.

**The local mailbox** (`EMAIL_TRANSPORT=mailbox`) keeps the last 500 messages in the app's memory, until it restarts. Read one address with
`GET /api/mailbox?to=<address>`, without a login: `{ "messages": [{ id, to, subject, text, html, at }] }`, newest first. Anybody who reaches
the app can read it, so it is allowed only where `APP_ENV` is `development`, `testing`, `e2e` or `preview`. Anywhere else the app doesn't
start, and the address is a 404. Compose sets it for app-dev and app-test. For `pnpm dev`, put it in
`.env.development`; app-dev uses the same database, so a message can then be in either mailbox.

**Watch it:** `/api/health` is public, so its `email` field says only `ok` or `late`: `late` when a message waits more than 120 s past its time,
or when the worker finished no round in the last 120 s (also in the first seconds after a start). It never changes the HTTP status.
`pnpm pipeline status` prints it with the counts of the newest `email_status` log line:

| `pipeline status` | meaning |
|---|---|
| `email=ok http` | all right, and which transport the running app uses: `off`, `mailbox` or `http` |
| `failed=<n>` | messages given up in the last 24 hours |
| `waiting=<n>s` | how long the longest-due message has waited past its time |
| `email=?` | an image that predates the field |

**When messages fail or wait:**
- `failed=`: find the `email_failed` lines. Their `code` is in the table above, or `expired` (it was tried until its expiry date; the `email_retry`
  lines with the same `id` say why) or `unreadable` (see below). A failed message is not sent again: its content is gone, so the person asks
  for a new one. `expired` can also mean that it was sent and the confirmation was lost.
- `email_retry` lines: the provider refuses or doesn't answer. They are the only sign until messages fail, because one that is tried again has its
  next time still ahead and is not late. Put right what the `code` says and deploy. Messages that have not expired then go out by themselves.
- `waiting=` with `off`: email was turned off while messages waited. With a transport: the provider is slow and more comes in than goes out.
- `email=late` without `waiting=`: the worker can't reach the database (`email_tick` lines), or has stopped. If it stays, restart the app.
- `email_limited`: an address passed 5 messages an hour or 10 a day, or a kind passed 200 an hour. Nothing was queued.

**A new `BETTER_AUTH_SECRET`** makes every waiting message `unreadable`: it fails at once and can't be sent again. Nobody gets what was asked for
in the minutes before the change. Two apps with different secrets on one database do the same to each other, so only one of them may have a transport.

## Sign-in methods (CLK-468)

`src/config/sign-in.ts` says how people sign in to this product: password, Google, link by email, and whether a new account has to
confirm its address. It is code, so a change is a PR and a deploy. Hourglass has the password, and the confirmation where email
can be sent. Google (CLK-469), the link (CLK-470) and the confirmation itself (CLK-88) are not built yet: the first two can't be
switched on, and nothing asks for the third.

| part | settings in `.env.<env>` |
|---|---|
| password | none |
| Google | `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` |
| link by email, confirming an address | email: `EMAIL_TRANSPORT` and what it needs ("Email" above) |

| the product has it, and the environment has | then |
|---|---|
| all its settings | it is on |
| none of them | it is off there. The log has a `sign_in_off` line from the start, `/api/health` says `not configured`, and `pnpm pipeline status` names the settings under the app's line |
| half of them | the app doesn't start: `refusing to start:` and the names, never a value |
| no method at all that works | the app doesn't start, the same way |

`/api/health` has `signIn: { password, google, emailLink, confirmEmail }`, each `on`, `off` (the product doesn't have it) or
`not configured`. An image that predates the field has none, and `pipeline status` then says nothing about it.

**Before you switch a method off**, count who would have no way in. Sessions stay, so people notice only at their next login. For the password:
`select count(*) from "user" u where deleted_at is null and not exists (select 1 from account a where a.user_id = u.id and a.provider_id <> 'credential')`.
With the link by email on, those people can still use it.

## Bidi control cleanup (CLK-155)

The input boundary strips bidirectional embedding, override and isolate controls (U+202A-U+202E, U+2066-U+2069) from
descriptions and from client, project and tag names (`stripBidiControls`, `src/lib/text.ts`); LRM/RLM, ZWJ and RTL text stay.
Rows stored before that are cleaned once by `scripts/sql/strip-bidi-controls.sql`, which only touches rows that still contain
one, so running it twice changes nothing. A name whose stripped form would collide with another is left alone. Run it per
environment in one transaction (production only by the owner, after a backup):
`psql -1 -f scripts/sql/strip-bidi-controls.sql`. Still dirty afterwards (names that collided):
`select id, name from clients where name ~ '[\u202A-\u202E\u2066-\u2069]'` (same for `projects` and `tags`).

## Billing (CLK-456)

Off everywhere today: no environment sets `BILLING_PROVIDER`, so every workspace keeps everything and no page makes an extra query. To switch it off again at any time, empty that setting and deploy.

| setting | value |
|---|---|
| `BILLING_PROVIDER` | empty (off), `fake` or `stripe`. `fake` is the test provider, allowed only where `APP_ENV` is development, testing, e2e or preview. Until CLK-458 builds it, it only moves the date below: nobody can pay, no job runs and the webhook address answers 404. `stripe`: see "Turning Stripe on" |
| `BILLING_FAKE_STARTS_AT` | with `fake`: an instant like `2031-01-31T00:00:00Z`. Workspaces created from then on have to choose a plan. Empty: nobody has to |
| `STRIPE_SECRET_KEY` | a live key in production, a test key anywhere else |
| `STRIPE_WEBHOOK_SECRET` | the signing secret of the webhook address |
| `STRIPE_PRICES` | `team_monthly=<id>,team_yearly=<id>`: every price in `src/config/billing.ts` once. Older ids of a price follow after `\|`; the first is the one we sell |

A missing, wrong or forbidden setting stops the boot with `refusing to start:` and the setting's name, never its value. The deploy's health check then keeps the version that runs. The deploy rehearsal works on a copy of production's data, so it gets no billing setting and refuses one.

### Events from the payment provider (CLK-457)

`POST /api/billing/webhook/<provider>` checks the signature, stores the event's id in `billing_events` and answers. Right after that, and every 30 s in a job of the app process, we ask the provider about the subscription the event names, and only that answer changes our copy. So events may come late, twice or in any order, and deleting one or sending it again is safe.

| answer | why |
|---|---|
| 200 | stored, or we had it already |
| 400 | the signature is missing, wrong or more than 5 minutes old, or the event is of the other mode: a test event in production, a live one anywhere else |
| 404 | billing is off, or another provider is configured |
| 413 | more than 256 KB |
| 500 | the database failed, or a signed event has a shape we don't know. The provider sends it again, for days |

| log line | level | what to do |
|---|---|---|
| `billing_synced` | info | nothing |
| `billing_retry` | warn | nothing yet: it is tried again after 1, 5, 15 and 60 minutes, then every 3 hours. `code` says why: `http-401` or `http-403` is the key, `timeout`, `network` and `http-5xx` are the provider, `sqlstate-…` is our database |
| `billing_gave_up` | error | ten tries failed. Fix what `code` says, then send the event again from the provider's dashboard. With `step` `close-checkout` there is no event: for a day the provider said that a workspace's payment page doesn't exist, so the workspace may buy again. Look at the key and the account, and for a payment on the old page |
| `billing_unknown_subscription` | error | **somebody may have paid and has no plan.** `not-found`: the provider doesn't know it, so look at the key and the account first; nobody's plan was changed. `no-reference` or `unknown-reference`: it wasn't bought through our page, or its workspace is gone. Look the subscription up at the provider. Once the cause is fixed, send the event again |
| `billing_unknown_price` | error | a price is missing in `STRIPE_PRICES`. The customer has the best plan until it is added |
| `billing_unsigned` | warn | at most one a minute, with the `count` since the last one. Many of them: the signing secret is wrong, the events are of the other mode (test or live), or somebody is guessing |
| `billing_failed` | error | `step` is `receive` (answered 500), `after`, `start`, or the job `inbox` or `numbers`. A job runs again at its next turn. For one person who wanted to buy or to change something it is `checkout`, `close-checkout` or `portal`: they saw that it didn't work and can try again. While `close-checkout` fails, that workspace gets no new payment page |
| `billing_attention` | error | **a person has to look.** `gaveUpLastDay` and `unassignedLastDay` count the events of the last day that ended as `billing_gave_up` and `billing_unknown_subscription`; `oldestDueSeconds` is how late the oldest waiting event is, and over 15 minutes is too late. Without numbers and with a `code`, they couldn't be read. The lines before it have the ids. Written once when things turn wrong, then at most once an hour while they stay wrong. The alert to a person (CLK-56) listens to this name, so keep it |

`GET /api/health` is public, so for billing it says only whether it is all right: `"billing":{"ok":true}`, no provider, count or date. `ok` is true with billing off. It is false for the reasons of `billing_attention`, when the jobs didn't start, and when nobody has counted for 10 minutes. The first count is a minute after the start; until then it is true. It never changes the HTTP status, so trouble in billing fails no deploy and no health check. `pnpm pipeline status` shows it as `billing=ok` or `billing=attention`, and for attention also the command that prints the last `billing_attention` line of that container. The detail is only in the log.

An event that came to nothing is opened again when the provider repeats its id, so send it again only **after** its error line. While its last try is still running, a repeat changes nothing. Neither does a repeat of an applied event.

## Rate limits (CLK-83)

- **No client IP.** Docker Desktop delivers every connection, local or remote, from the network gateway, `TRUSTED_PROXY_HOPS`
  is unset and `clientIp()` returns null in every environment. No sign-up limit reads an IP or any request header, so none
  can be spoofed.
- **Sign-up** (`createSignupGuard`, in memory, per process): per normalized email 5 per 15 minutes, per email domain 20 per
  15 minutes, and a global cap of 250 per 15 minutes. The domain tier is skipped for the shared-mailbox providers in
  `CONSUMER_DOMAINS` (gmail.com and so on), so no client can lock out every new user of one provider. A sign-up through a
  still-valid invite bound to that exact address (CLK-169) skips the domain tier as well: it neither checks nor uses it. An attempt refused by
  any limit records nothing in any limit, so a client draining its own email or domain can't use up the global cap. A deploy
  or restart resets the counts.
- **Login** is unchanged (CLK-47): a per-email delay lane in memory plus a per-account ceiling in Postgres (`login_attempts`).
- **Residual risk**: a client that rotates the email on every request can use up the global cap, at one consumer provider
  (rotating local parts) or across domains, and sign-ups are then refused for everyone for as long as the flood lasts. Holding
  it costs 250 attempts per 15-minute window (about 1,000 an hour), against 300 per hour with the old shared bucket. It can't
  be closed without a client identity or email verification. An attacker can also make their own workspace, invite many
  addresses at a victim domain and sign each one up through its invite: those skip the domain tier but still hit the
  per-email and global tiers, the same ceiling as rotating domains. Invites are not capped per workspace, so one account can
  make as many as it likes: the bound is those two tiers, not the 20 per domain. Capping pending invites would close it.
- **Targeted lockout**: 20 attempts per window at one domain refuse every later sign-up at that domain, including a
  company's own domain and any shared-mailbox host missing from `CONSUMER_DOMAINS` (add it there: one line, and extend the
  `it.each` "consumer providers skip the domain tier" in `src/server/rate-limit.test.ts`), except sign-ups through an invite
  bound to that exact address (CLK-169), which check only the per-email and global tiers. The cost to the attacker is 20
  requests per 15 minutes; 5 requests do the same to one address (and to an invited address).
- **Testing**: personas and QA share one domain's 20 sign-ups per 15 minutes, so use distinct domains, or a consumer one,
  for heavy sign-up testing. Throwaway servers (`e2e`, `preview`) run the higher `e2e` profile.
- Per-IP limits wait for CLK-114, which needs a real edge in front of the app.

## Turning Stripe on (CLK-462)

Nothing talks to Stripe until `BILLING_PROVIDER` is `stripe`. These steps are the owner's: agents never open the dashboard or type a key. Do them in a sandbox with its own test keys first, then again in live mode. Stripe can only deliver events to a public HTTPS address, so production needs one before the live round.

The facts below are from docs.stripe.com, read on 2026-12-31 for API version `2026-12-16.endive`, the version every request names (`src/server/billing/providers/stripe-http.ts`).

1. **Product and prices.** One product with one monthly and one yearly price, per unit, licensed (not metered, not tiered). Not in ISK or UGX: Stripe counts those with two decimals and we count them without, so the page would show a hundred times the amount.
2. **Payment methods.** Cards only, with the wallets that use a card. Stripe makes no second attempt with some others, and the subscription then goes straight to what step 3 sets for "all retries failed".
3. **Failed payments** (Billing, Revenue recovery, Retries). We promise 21 days on the plan after a failed payment (`GRACE_DAYS` in `src/lib/billing/plan.ts`), so Stripe may not end or pause a subscription before that:

   | setting | value | why |
   |---|---|---|
   | Smart Retries | on, up to 8 retries within **1 month** | The default, 2 weeks, would end the plan a week early. 3 weeks is 21 days from Stripe's first failure, and ours start a moment later |
   | If all retries for a payment fail | **Cancel the subscription** | By then the plan has lapsed anyway. "Leave past-due" would go on charging somebody who has no plan |
   | When the first payment attempt for a renewal fails | do **not** pause | A paused subscription has no plan, from the first day |

   No custom retry schedule and no automation that changes these. A payment that works between day 21 and the end of the month brings the plan back by itself. Stripe doesn't retry a card issued in India: the first run on the test account (CLK-478) checks what happens to its subscription.
4. **Checkout settings.** Leave "limit customers to one subscription" off: Stripe recognizes a customer by the email address, and one person may pay for two workspaces. It also doesn't count a trial, and every new customer starts in one. We refuse a second subscription for the same workspace ourselves, and close its earlier payment page before there is a new one. Turn **Adaptive Pricing off** in the payment settings: it lets a customer pay in the local currency, at a higher price, while our Plan page shows the price's own currency.
5. **Customer portal.** Cancel subscription: on, at the end of the billing period. Payment methods, billing information and invoice history: on. Switch plan, update quantities and pause subscriptions: **off**. We set the number of people, and a pause would take the plan away.
6. **Key.** A restricted key (`rk_…`), never the full one (`sk_…`). The dashboard calls it "Create secret key": choose custom permissions there, not full access, and only these:

   | permission | for |
   |---|---|
   | Checkout Sessions: write | starting a purchase, closing its page, reading what became of it |
   | Customer portal: write | opening the portal |
   | Subscriptions: write (includes read, and the items) | reading them, the number of people, stopping the renewal |
   | Prices: read (`plan_read`) | a purchase names a price |

7. **Webhook endpoint.** Address `<app>/api/billing/webhook/stripe`, API version `2026-12-16.endive`, snapshot events (not thin ones), and exactly these five: `customer.subscription.created`, `.updated`, `.deleted`, `.paused`, `.resumed`. If that version isn't offered any more, take the newest: of an event we read only the id, type, date, mode and the subscription's id. The version of our own requests doesn't depend on it.
8. **Settings**, in the environment's own file: `BILLING_PROVIDER` (`stripe`), `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICES` (`team_monthly=<price id>,team_yearly=<price id>`). Then deploy. A missing or wrong one stops the boot and is named, never shown. A test key is refused in production, and a live key everywhere else.

**Turning billing off in an emergency:** empty `BILLING_PROVIDER` and deploy. The other settings may stay: in production a live key doesn't stop the boot then, and nothing uses it. Outside production a live key always stops it, also with billing off or on the test provider, because it has no business there.

**A new price for the same plan:** create it at Stripe and put its id first, the old one after a `|`: `team_monthly=<new id>|<old id>`. The first is sold, and who pays the old one keeps the plan.

**Changing the webhook secret:** at Stripe, "Roll secret" on the endpoint, and let the old one expire after up to 7 days, not at once. Until then Stripe signs every event with both, and we accept either. Put the new one in `STRIPE_WEBHOOK_SECRET` and deploy before the old one expires. Events that were refused in between are sent again by Stripe, or from its dashboard.

**Changing the key:** create a second one with the same permissions, set `STRIPE_SECRET_KEY`, deploy, and expire the old one only when the new version runs.

**What an error says.** A `ProviderError` has one of our codes, never Stripe's text, which can hold an address or a part of the key. Stripe's own page for the request (Workbench, Logs) has the rest.

| code | meaning | what to do |
|---|---|---|
| `timeout`, `network` | no answer within 10 s, or none at all. Stripe may have done it | nothing: it is tried again |
| `http-401`, `http-403` | wrong or expired key, or one without the permission | step 6 |
| `http-409`, `http-429` | the same purchase is being started twice, or too many requests | nothing: it is tried again |
| other `http-…` | refused, or Stripe has a fault | look at the request at Stripe |
| `bad-answer` | an answer or a signed event without the documented shape. Our copy stays as it was | check the endpoint's API version and that it sends snapshot events; then it is a bug of ours |
| `wrong-mode` | an answer from the other mode: test data where money is real, or the other way round | the key belongs to another environment. An event of the other mode has no code: it is refused like one that isn't signed |
| `bad-id` | an id that can't be one of Stripe's. Nothing was asked | a bug of ours |

## Security headers (CLK-84, CLK-204)
`next.config.ts` (`SECURITY_HEADERS`) sends these on pages, API routes, 404s, static files, the proxy's redirects and the
paths the proxy skips. The one exception is the two `redirects()` entries in `next.config.ts` (`/`, `/reports`): Next
answers them without applying `headers()`. They render no document, and the target page sends the headers. The script CSP below replaces the `Content-Security-Policy` value on the pages the proxy serves under enforce.

| header | value |
|---|---|
| `Content-Security-Policy` | `frame-ancestors 'none'` |
| `X-Frame-Options` | `DENY` |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `same-origin` |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()` |

`Permissions-Policy` turns each listed feature off for our pages and anything they embed, because the app uses none of them
(`interest-cohort` opts out of ad cohorts). A feature that needs one removes it from the list in the same PR and changes the
value in `tests/permissions-policy.ts`. The unit test, `tests/e2e/security-headers.spec.ts` and the deploy smoke
(`tests/smoke/headers.spec.ts`) fail when the header is missing or differs.

`Referrer-Policy: same-origin` (CLK-374) sends the address of the page to this app only: another site gets no `Referer`,
and `Origin: null` on a form posted to it. Do not tighten it to `no-referrer`: the browser then sends `Origin: null` on a
form it posts to this app itself, before the scripts have loaded, and Next refuses the server action with a 500.

## Script CSP (CLK-97, CLK-168)

- `src/proxy.ts` makes a 128-bit nonce per request and sets `script-src 'self' 'nonce-<n>' 'strict-dynamic'; object-src 'none'; base-uri 'none'; report-uri /api/csp-report` (policy in `src/lib/csp.ts`). Next reads the nonce from the forwarded request header and puts it on its scripts; the root layout reads `x-nonce` for the theme script and hands it to Base UI's `<CSPProvider nonce>`. There is no `'unsafe-inline'`, and only development adds `'unsafe-eval'`. Every page renders per request, so none is prerendered or cached.
- **Mode, per environment.** `CSP_MODE_BY_ENV` in `src/lib/csp.ts` maps the container's `APP_ENV` (from committed compose `environment:`) to a mode. It lives in the image, so `pnpm run pipeline rollback --env production` restores the previous mode with the previous code. Today `development`, `testing`, `e2e`, `preview` and `ci-standin` (the throwaway stand-ins of the deploy integration tests) enforce; `production` and `rehearsal` (the production image on a production copy) are report-only until CLK-168b flips `PRODUCTION_CSP` to `"enforce"` (one line). An unknown or unset `APP_ENV` enforces. `next dev` (`NODE_ENV=development`, `pnpm dev`) stays report-only, because Next's dev overlay is untested under enforce; app-dev is a production build and enforces.
  - Enforce sends `Content-Security-Policy` with `frame-ancestors 'none'` (it replaces CLK-84's header of the same name). Report-only sends `Content-Security-Policy-Report-Only` without `frame-ancestors` (browsers ignore it there); CLK-84's `next.config.ts` header still covers framing, and the paths the matcher skips.
  - `HOURGLASS_CSP=enforce|report-only` is the explicit override (exact values only). Only the throwaway servers set it: `startStandalone` and the release gate's container, both from `E2E_SERVER_SETTINGS` (`scripts/lib/e2e-server.ts`, CLK-180). It is never set in a compose file, a Dockerfile `ENV` or an `.env.*` file. `tests/unit/compose-logging.test.ts` checks compose, `scripts/lib/dockerfile-env.test.ts` pins the image's runtime `ENV` to `IMAGE_RUNTIME_ENV`, and the deploy smoke catches an env file.
- **The smoke asserts the real mode.** `tests/smoke/csp.spec.ts` compares `GET /login` on the wire (`headersArray()`, so a doubled header shows) with `expectedCspMode(SMOKE_ENV)` from the same commit as the image (`scripts/lib/csp-smoke.ts`): header names and counts, the nonce on every `<script>`, `frame-ancestors`, `report-uri`. A mismatch fails the deploy's smoke and the deploy swaps back. It also checks that `/icon.svg` (matcher-skipped) still has CLK-84's `frame-ancestors 'none'`. Rollback smokes from the target commit's own tree (below), so a rollback across the flip expects the target's mode.
- **Seeing violations.** In a real browser's DevTools console, `[Report Only] Refused to ...` lines are violations in report-only mode and `Refused to ...` errors are violations under enforce. Every e2e and visual test fails on one through the collector (`tests/e2e/fixtures/csp.ts`, which logs `[csp-violation]` lines), including pages in contexts a test makes with `browser.newContext()` or `browser.newPage()` and the shared account's sign-up. The lint rule keeps specs on it.
- **The report endpoint, `POST /api/csp-report`** (`src/server/csp-report.ts`; Chrome, Firefox and Safari send `application/csp-report` for `report-uri`). It is outside the proxy matcher, so it needs neither nonce nor login, and Next never buffers its body. It reads at most 8 KiB (413 beyond that, also for a chunked body with no `content-length`), answers 204, and stores nothing. It writes one stderr JSON line per distinct violation, `{"level":"warn","evt":"csp_violation",time,directive,disposition,blocked,host,path,source,dropped,droppedGlobal,app}`, with allow-listed fields only: the page URL becomes a path template (`/invite/<token>` is `/invite/*`), blocked and source URLs become a class (`inline`, `eval`, `self`, `other-origin`, `extension`, `data`, `blob`, `none`, `other`) plus a validated host, and there is no `'report-sample'`, so no script text is sent.
  - One line per tuple (`directive|disposition|blocked|source|host|path`) per minute. `dropped` counts that tuple's repeats since its last line. A tuple the overall cap (20 lines a minute) refused counts in `droppedGlobal`, which is cumulative since boot and on every line: **any value above 0 means a violation nobody saw**.
  - `pnpm csp:report --env testing|production [--probe]` summarizes it (below). `--probe` posts one synthetic report on a path unique to the run (own bucket, 2 a minute) and requires that exact line, so "0 violations" can't mean "reporting is broken".
- **The soak** (`pnpm csp:report`, `scripts/lib/csp-soak.ts`). It reads `docker logs --timestamps` of `app-test` or `app-prod`, groups first-party lines and counts extension noise separately, writes `.ai-setup/runs/csp-soak/<env>-<container12>.json` (overwritten per container) and prints coverage over every snapshot of that env. Coverage starts at the first line still in the log (json-file rotation drops the oldest), summed over containers. Exit 1 unless this snapshot is clean: no first-party line, `droppedGlobal` 0, probe ok when `--probe` was given. Run it with `--probe` right before every production deploy (the container's logs go with it) and once at the end.
  - **Gate for CLK-168b**, written as `CSP SOAK OK` by QA with the snapshot paths: production coverage of at least 24 h with every snapshot probed; 0 first-party lines, or each group explained in the log as not ours; `droppedGlobal` 0 in every snapshot (otherwise find the flood source and restart the soak); and testing under enforce over the same period (one QA regression pass clean, and `pnpm csp:report --env testing` clean). Zero reports can also mean no traffic: the full e2e under enforce on the release image and QA's regression on testing are the primary evidence for our own pages, and the soak adds real browsers and extensions.
  - After the flip (CLK-168b): `pnpm csp:report --env production --probe` at +1 h and +24 h, with 0 first-party `enforce` lines.
- **A page broken under enforce:** `pnpm run pipeline rollback --env production` (production) or deploy the previous commit (testing, app-dev), or revert the change. The previous image carries the previous mode. No data is involved. A first-party enforce violation on production that blocks a core flow is `sev: 1`: roll back first, investigate second.
- **A rollback that stops at `export`.** `pnpm run pipeline rollback --env production` first exports the target commit's tree (`prepareSmokeTree`) so it can run that commit's own smoke suite, and only then swaps. If it stops at `export`, production was not touched and still serves the current image. Free disk (old `hourglass:*` images, `.ai-setup/runs/`), or run `git fetch origin` if the target's objects are missing (the target is on origin/main), then run `pnpm run pipeline rollback --env production` again. There is no flag that skips the target-tree smoke.
- **Skipped paths:** the proxy matcher skips only `_next/static`, `_next/image`, `favicon.ico`, `icon.svg` and `api/csp-report`. Any other path, including a dynamic segment that ends in an extension such as `/invite/x.png`, goes through the proxy and gets the nonce CSP (an unauthenticated `/foo.png` redirects to `/login`). The skipped paths get only CLK-84's header.
- **New inline scripts:** Base UI components such as `Tabs.Indicator` or `Slider.Thumb` render an inline script before hydration, and the root layout's `<CSPProvider nonce>` gives it the nonce. `next/script` needs the nonce the same way. Without it the collector fails CI.
- **Rollback drill (CLK-168 AC4)** ran once on testing and is logged on the ticket: throwaway branch with `testing: "report-only"`, `pnpm run pipeline deploy --env testing --allow-branch`, the smoke passed expecting report-only, the tip's smoke failed against it with a mode mismatch, then `pnpm pipeline deploy-testing` restored the tip. Before it, `pnpm pipeline status` must show `cd: none live` or a run that doesn't target testing: a CD run redeploys the testing tip within 60 s and would void the drill.

## Dependency advisories (CLK-249)
The `audit` stage of `pnpm pipeline ci` (right after `migrations`, so every PR and release head runs it) makes one
uncached `pnpm audit --json` call. By hand: `pnpm run audit` (`pnpm audit` without `run` is pnpm's own command).

The call runs in a throwaway folder that holds only the lockfile and a bare `package.json`, with an environment built
from `PATH` alone and the public registry. pnpm has many settings and hooks that drop advisories (`audit.ignore`,
`optional: false`, a pnpmfile, `PNPM_CONFIG_*`, user-level config); none of them reaches this call, so `pnpm audit
--ignore` or `--fix` changes nothing here. `audit-allow.json` is the only exception list. A proxy or a private registry
is not picked up either.

| advisory | the stage |
|---|---|
| critical, anywhere | fails; no entry clears it, it needs the owner |
| high, anywhere | fails unless `audit-allow.json` lists it, for at most 14 days |
| moderate in the runtime tree (`pnpm audit --prod`) | fails unless `audit-allow.json` lists it, for at most 90 days |
| anything else (dev-only moderate, low, info) | prints a note |

It also fails when the registry can't be asked (pnpm retries for about a minute first), or when it can't name the known
advisory of `minimist@0.0.8` (asked twice). A clean reply is `{}`, so a mirror with no advisory data would otherwise
look clean. The message carries the HTTP status or the network cause; run it again later.

A new advisory turns every branch red. Triage it in this order:
1. **Fix**: upgrade the dependency that brings it in, one package or family per commit (TEAM.md, "Sprint start:
   dependency review"). next, react, better-auth, drizzle and postgres are critical dependencies: get the owner's yes.
2. **Override**: when the parent pins a vulnerable version, add a scoped `parent>child: <range>` under `overrides` in
   `pnpm-workspace.yaml` with the GHSA in a comment. Run `pnpm install --lockfile-only`, read
   `git diff pnpm-lock.yaml` (only the override's own effect may move), then `pnpm install --frozen-lockfile` and prove
   the parent still works.
3. **Allow**: add an entry to `audit-allow.json`, all five fields required. Past `expires` the stage fails until the
   entry is fixed or renewed with a new reason.
   - A **high with no fix**: file the ticket that will fix it, check that no fixed version or override exists, write why
     it can't hurt us meanwhile, and set `expires` at most 14 days out. Renewing means checking for a fix again.
   - A **runtime moderate**: at most 90 days out.
   - A **critical** can't be allowed. Stop and ask the owner (`human-required/open/`).

```json
[{ "ghsa": "GHSA-xxxx-xxxx-xxxx", "package": "name", "reason": "why it can't hurt us", "ticket": "CLK-123", "expires": "2027-01-07" }]
```

Overrides that set a floor (`vite`, core-utils' `esbuild`) are also held by `scripts/lib/audit.test.ts`.

## Look around
- `pnpm pipeline status`: containers, health, and which commit and branch app-test and app-prod run (with where that
  commit stands on `origin/<branch>`). `column -t -s $'\t' .ai-setup/deploys.tsv`: history, with the branch per run.
- Test hooks (testing with `--allow-branch` only; production and rollback refuse them): `HOURGLASS_DEPLOY_FAIL_AT=<step>`
  fails after that step, `HOURGLASS_DEPLOY_SLOW_PHASE=<phase>` holds one (`build`, `regression`, `backup`, ...), `HOURGLASS_DEPLOY_BREAK_SMOKE=1` fails the smoke,
  `HOURGLASS_DEPLOY_BREAK_REGRESSION=1` fails the regression, `HOURGLASS_DEPLOY_REGRESSION_SPEC=<spec>` shortens it.
  `deploy-phases.test.ts` deploys only to its own `app-ci-*` container; `assertStandalone` refuses app-test and app-prod.
