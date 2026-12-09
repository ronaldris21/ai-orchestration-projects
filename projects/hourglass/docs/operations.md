# Operations: deploys, backups, restores, rollbacks

Production (:3200, `db-prod`) holds customer data. It changes only through `pnpm pipeline deploy` and
`pnpm pipeline rollback`. Code: `scripts/lib/deploy/`. Containers: `infra/docker-compose.yml` (`app-test`, `app-prod`
sit behind the `app` profile, so a plain `docker compose up -d` never recreates them). **Never run a plain
`docker compose up -d`: compose recreates every database whose settings differ from that checkout's file. That is
db-dev and db-test (it hosts the deploy and cd locks and every CI database), and db-prod too once CLK-101 changes its block.**

## Deploy: `pnpm pipeline deploy` / `pnpm pipeline deploy-testing`
Branch flow (TEAM.md): ticket → `dev` → `testing` → `main`. Each env takes only a clean tree whose HEAD (on the branch
or detached) is exactly the `origin/main` tip (`deploy`, steps 1–5) or the `origin/testing` tip (`deploy-testing`, steps
1–2, including 1b). `--allow-branch` ships any other commit to **testing only**. `pnpm pipeline <name>` takes **no arguments**
(pnpm 12 rejects them), so with flags write `pnpm run pipeline deploy --env testing [--allow-branch]`.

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
   - **Connections**: the regression peaks at **29** db-test connections of its own (release container 10, 3 Playwright
     workers x 2, the seeded-login seed child 10, globalSetup 1, create and migrate 1, admin 1), so the deploy's peak
     is **30 with the `deploy` lock**. db-test has `max_connections` 100 and CI plus MCP sessions can already near it
     (CLK-92, CLK-127 caps the pools). When Postgres refuses with 53300 the message starts with
     `db-test out of connections (53300), not a product failure`: nobody should chase a spec. Re-run when CI is idle.
   - Test hooks: `HOURGLASS_DEPLOY_BREAK_REGRESSION=1` makes `health.spec.ts` fail for real, and
     `HOURGLASS_DEPLOY_REGRESSION_SPEC=tests/e2e/<name>.spec.ts` runs one spec (the `✔` line and the deploy record end with
     ` (only <spec>)`). Both are refused for production, rollback and CD.
2. **test**: apply db-test's memory limit live (`docker update`; never a restart, the locks and CI databases live on
   db-test), migrate the testing DB, swap `app-test`, wait until `/api/health` reports the new version, run the
   smoke suite (`tests/smoke` from the pinned commit: signed out, read-only) against :3100. On failure `app-test`
   goes back to its previous image (migrations stay: expand-only).
3. **backup**: `pg_dump` production to `.ai-setup/backups/prod-<UTC time>-<sha12>.dump` (gitignored, mode 600,
   `.partial` until complete), with row counts from the same snapshot. Keeps 10; pruned only once step 4 passes.
4. **rehearsal**: restore *that backup file* into `rehearsal_<sha12>_<ms>_<hex>` on the testing server, and require
   its row counts to equal production's (so every backup is proven restorable) → migrate the copy (a second run must
   be a no-op) → no table or row lost → boot the new image on the copy → drop it. Production is untouched so far.
5. **prod**: migrate production (`pnpm db:migrate` refuses it), swap `app-prod`, wait for health, smoke-test :3200.
6. **on failure or stop in step 5**: swap `app-prod` back to the previous image and print the restore command. The
   database is **never** restored automatically: expand → migrate → contract keeps the old version working.
7. Every run appends a line to `.ai-setup/deploys.tsv` (time, action, sha, result, duration, previous sha, failed step).

## Race safety
- `deploy` and `rollback` hold one exclusive lock, `deploy` (`scripts/lib/lock.ts`: a Postgres advisory lock on the
  testing server, exactly one holder, freed when the holder exits or dies). A second run exits at once with
  `deploy in progress by <pid> since <time>` (exit 75 from `pnpm run pipeline deploy`; `pnpm pipeline deploy` reports it as exit 1) and changes nothing.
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
- App connections (`src/db/client.ts`) carry `statement_timeout` 15 s and `idle_in_transaction_session_timeout` 30 s as
  startup parameters, and `application_name = hourglass-app`: `select application_name, count(*) from pg_stat_activity group by 1`
  shows whether a running container has them.
- **Rollback is one-way once a `-- concurrently:` migration is on `origin/main`.** Until then, reverting CLK-70 restores
  Drizzle's `migrate()`, which reads our `__drizzle_migrations` rows correctly. After the first concurrent migration
  deploys, Drizzle's `migrate()` fails on every fresh database (CI throwaway DBs, previews, e2e) with "cannot run inside a
  transaction block", and deleting the migration is refused (`deployed-edit`). So a runner bug is fixed forward with a
  PR that corrects `scripts/lib/migrate.ts`. `pnpm pipeline rollback` (app image only) keeps working throughout.

## Rollback: `pnpm pipeline rollback`
Swaps `app-prod` to the newest successful `origin/main` deploy older than the running one (from `deploys.tsv`,
skipping commits rolled back away from; after a failed deploy, the image it replaced), checks health and smoke.
It never touches the database. Running it again goes one more deploy back. It keeps the current compose settings: undo
one through dev → testing → main.

## Memory guards (CLK-68)
One Docker VM serves every environment. A VM-wide OOM kills the process with the highest `oom_badness` (memory used +
`oom_score_adj`); `mem_reservation` (cgroup `memory.low`) does not stop the OOM killer from choosing the container.
- **Production**: app-prod `oom_score_adj` -500 and a `mem_reservation` at its next swap, **no `mem_limit`** (a cap would
  cause the kill this prevents). db-prod has no protection yet: its compose block is unchanged (a plain `up -d` can't
  recreate it), and CLK-101's cutover to its own Docker daemon creates it with 512m / -900 / 60 s.
- **Development and testing**: `mem_limit` (swap = 2 x) on db-dev, db-test, app-dev, app-test. The apps get it at their
  next deploy; db-dev and db-test live (`docker update`, never a restart; skipped, with "NOT updated" in the log and the deploy going on, when the container uses over 80 % of the new limit or docker can't be read). Too low (OOM kills in `docker logs`)? Run
  `docker update --memory <bigger> --memory-swap <2x> <container>`, then fix compose in a PR.
- Values: 2 x the measured peak, with floors (`pnpm mem sample --seconds N`). `pnpm mem check`: every running service
  matches compose (exit 1 on a mismatch; db-dev/db-test recreate-only fields are a note). `pnpm mem probe <container>`: `victim=B` (exit 0) means it is protected.

## Restore (a human decision, never automatic)
Only for data loss or corruption. Stop writes first (`docker compose -f infra/docker-compose.yml stop app-prod`), then:

    docker compose -f infra/docker-compose.yml exec -T db-prod \
      sh -c 'pg_restore --clean --if-exists --no-owner -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
      < .ai-setup/backups/prod-<time>-<sha>.dump

Then start `app-prod` and check `pnpm pipeline status`. A failed deploy prints this command with the right file.

## Logs

Read them with `docker logs clockify-app-prod-1` (`app-test`, `app-dev` likewise). Every line the app prints is one JSON
object; the app containers keep 5 files of 10 MB each (`json-file`, set in `infra/docker-compose*.yml`; a deploy recreates
the container with it). The database containers keep Docker's default until their next recreate (db-prod: CLK-101's cutover).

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
```

- `request_error`: one per server error, from `onRequestError` (`src/instrumentation.ts`). `idsError` is `timeout` or
  `failed` when the session lookup could not name the user (the IDs are then null). The same `digest` is what the error
  boundary (`src/app/error.tsx`, `global-error.tsx`) shows the user as the reference. An error Next reports twice with
  one digest within 60 s is written once, so identical failures in a burst are one line.
- `console`: everything libraries and Next print through `console.*`, redacted (first line, emails, URLs, tokens and
  secret environment values replaced). An error that has a `request_error` line is not repeated here.
- `uncaught`: a crash. Node may still print its own raw trace before it exits (follow-up).
- `src/lib/error-log.ts` owns the format. `pnpm prove:error-log` forces errors on a rehearsal copy and checks them in
  `docker logs`; `tests/e2e/error-logging.spec.ts` does the same in CI. Neither ever forces an error on app-test or app-prod.

## Look around
- `pnpm pipeline status`: containers, health, and which commit and branch app-test and app-prod run (with where that
  commit stands on `origin/<branch>`). `column -t -s $'\t' .ai-setup/deploys.tsv`: history, with the branch per run.
- Test hooks (testing with `--allow-branch` only; production and rollback refuse them): `HOURGLASS_DEPLOY_FAIL_AT=<step>`
  fails after that step, `HOURGLASS_DEPLOY_SLOW_PHASE=<phase>` holds one (`build`, `regression`, `backup`, ...), `HOURGLASS_DEPLOY_BREAK_SMOKE=1` fails the smoke,
  `HOURGLASS_DEPLOY_BREAK_REGRESSION=1` fails the regression, `HOURGLASS_DEPLOY_REGRESSION_SPEC=<spec>` shortens it.
  `deploy-phases.test.ts` deploys only to its own `app-ci-*` container; `assertStandalone` refuses app-test and app-prod.
