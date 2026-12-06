# Operations: deploys, backups, restores, rollbacks

Production (:3200, `db-prod`) holds customer data. It changes only through `pnpm pipeline deploy` and
`pnpm pipeline rollback`. Code: `scripts/lib/deploy/`. Containers: `infra/docker-compose.yml` (`app-test`, `app-prod`
sit behind the `app` profile, so a plain `docker compose up -d` never recreates them).

## Deploy: `pnpm pipeline deploy`
Production only takes a clean `main` whose tip is on `origin/main` (reviewed and merged). Anything else is refused.
`pnpm run pipeline deploy --allow-branch` ships another commit to **testing only** (steps 1–2, recorded as
`test-deploy`); `pnpm run`, because pnpm 12's built-in `pipeline` swallows unknown flags. Stops at the first failure:

1. **build**: `git archive <sha>` → `docker build -t hourglass:<sha12>`. Reuses the image if that commit was built before.
2. **test**: migrate the testing DB, swap `app-test`, wait until `/api/health` reports the new version, run the
   read-only smoke suite (`tests/smoke`, from the pinned commit) against :3100.
3. **backup**: `pg_dump` production straight to `.ai-setup/backups/prod-<UTC time>-<sha12>.dump` (gitignored, mode
   600, `.partial` until complete), with production's row counts read in the same snapshot. The last 10 are kept; older ones are pruned only after step 4 proves the new one restores.
4. **rehearsal**: restore *that backup file* into `rehearsal_<sha12>_<ms>_<hex>` on the testing server, and require
   its row counts to equal production's (so every backup is proven restorable) → migrate the copy (a second run must
   be a no-op) → no table or row lost → boot the new image on the copy → drop it. Production is untouched so far.
5. **prod**: migrate production, swap `app-prod`, wait for health, smoke-test :3200.
6. **on failure or interrupt in step 5**: swap `app-prod` back to the image it ran before and print the restore
   command. The database is **never** restored automatically: expand → migrate → contract keeps the old version working.
7. Every run appends a line to `.ai-setup/deploys.tsv` (time, action, sha, result, duration, previous sha, failed step).

The pipeline migrates production by calling the migrator itself after steps 3–4. It never runs `pnpm db:migrate`,
which refuses production (`HOURGLASS_DEPLOY=1` overrides that; nothing sets it).

## Race safety
- `deploy` and `rollback` hold one exclusive lock, `deploy` (`scripts/lib/lock.ts`: a Postgres advisory lock on the
  testing server, exactly one holder, freed when the holder exits or dies). A second run exits at once with
  `deploy in progress by <pid> since <time>` (exit 75) and changes nothing.
- The lock lives on one Postgres connection, so a dropped connection loses it, and `lock.signal` fires (lock.ts
  checks every 2 s). `lock.assertHeld()` runs at the start of every step and right before the backup, the production
  migrate and the app-prod swap. A lost lock stops the run like a signal does (below), and the run is recorded as
  `failed (deploy lock lost during <step>)`.
- The commit is pinned at the start: image, migrations, rehearsal and smoke suite all come from `git archive <sha>`.
- Migrations hold a Postgres advisory lock. Each rehearsal copy has a unique name, its run holds an advisory lock on
  that name while the copy exists, and the copy records its owner (`pid`, `host`) in its database comment, the same
  record CLK-1's `ci_`/`preview_` databases use. The sweep at deploy start drops a copy (and its container) only when
  its lock is free and its recorded owner pid is dead on this host; a live run's copy is never touched.
- Stopping (SIGINT/SIGTERM/SIGHUP, or the lock lost), in this order (`scripts/lib/deploy/guard.ts`): every running
  child (docker, pg_dump, pg_restore, playwright) is killed and awaited, so no `docker compose up` can finish behind
  our back. Then, if step 5 had started, app-prod is swapped back to the previous image and checked healthy. Only then
  is the run recorded as `failed (interrupted during <step>)` and the lock released. The rehearsal copy is dropped and
  a partial backup deleted along the way. A second signal only logs; it never skips the swap-back.

## Rollback: `pnpm pipeline rollback`
Swaps `app-prod` to the newest successful production deploy older than the running one that is on `origin/main`
(from `deploys.tsv`; commits already rolled back away from are skipped), waits for health, and smoke-tests it.
It never touches the database. Running it again goes one more deploy back. If app-prod was left on the image of a
deploy that failed (for example one killed mid-swap), rollback returns to the image that deploy replaced (its
`prev_sha` in `deploys.tsv`).

## Restore (a human decision, never automatic)
Only for data loss or corruption. Stop writes first (`docker compose -f infra/docker-compose.yml stop app-prod`), then:

    docker compose -f infra/docker-compose.yml exec -T db-prod \
      sh -c 'pg_restore --clean --if-exists --no-owner -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
      < .ai-setup/backups/prod-<time>-<sha>.dump

Then start `app-prod` again and run `pnpm pipeline status`. A failed deploy prints this command with the right file.

## Look around
- `pnpm pipeline status`: containers, image tags and health. `column -t -s $'\t' .ai-setup/deploys.tsv`: history.
- Test hook: `HOURGLASS_DEPLOY_FAIL_AT=<build|test|backup|rehearsal|prod>` fails the run right after that step's work.
