# Operations: deploys, backups, restores, rollbacks

Production (:3200, `db-prod`) holds customer data. It changes only through `pnpm pipeline deploy` and
`pnpm pipeline rollback`. Code: `scripts/lib/deploy/`. Containers: `infra/docker-compose.yml` (`app-test`, `app-prod`
sit behind the `app` profile, so a plain `docker compose up -d` never recreates them).

## Deploy: `pnpm pipeline deploy`
Run it from a clean `main` checkout (tracked files unchanged). `pnpm run pipeline deploy --allow-branch` deploys
another branch, for pre-merge proofs only (`pnpm run`, because plain `pnpm` swallows unknown flags).
It stops at the first failure. The steps:

1. **build**: `git archive <sha>` → `docker build -t hourglass:<sha12>`. Reuses the image if that commit was built before.
2. **test**: migrate the testing DB, swap `app-test` to the new tag, wait for `/api/health` to report the new
   version, run the smoke suite (`tests/smoke`, read-only) against :3100.
3. **rehearsal**: `pg_dump` production → restore into `rehearsal_<sha12>_<ms>_<hex>` on the testing server →
   migrate it (and again, which must be a no-op) → check that no table or row was lost → boot the new image against
   the copy and check its health → drop the copy. If the rehearsal fails, production is never touched.
4. **backup**: `pg_dump` production to `.ai-setup/backups/prod-<UTC time>-<sha12>.dump` (gitignored, mode 600,
   checked with `pg_restore --list`). The last 10 are kept.
5. **prod**: migrate production, swap `app-prod`, wait for health, smoke-test :3200.
6. **on failure in step 5**: swap `app-prod` back to the image it ran before and print the restore command.
   The database is **never** restored automatically: expand → migrate → contract keeps the old version working.
7. Every run appends a line to `.ai-setup/deploys.tsv` (time, action, sha, result, duration, previous sha, failed step).

## Race safety
- `deploy` and `rollback` hold one exclusive lock (`.ai-setup/.state/locks/deploy.lock` in the main checkout:
  O_EXCL file with pid + start time; a lock whose pid is dead is taken over). A second run exits at once with
  `deploy in progress by <pid> since <time>` (exit 75) and changes nothing.
- The commit is pinned at the start. The image, migrations and rehearsal all come from `git archive <sha>`, so
  commits landing on `main` mid-deploy can't leak in.
- Migrations hold a Postgres advisory lock. Rehearsal databases get unique names. Leftovers from a crashed deploy
  (rehearsal DBs, rehearsal containers) are swept at the start of the next deploy, under the lock.

## Rollback: `pnpm pipeline rollback`
Swaps `app-prod` to the newest successful deploy older than the running one (from `deploys.tsv`; commits already
rolled back away from are skipped), waits for health, and smoke-tests it. It never touches the database. Running it
again goes one more deploy back.

## Restore (a human decision, never automatic)
Only for data loss or corruption. Stop writes first (`docker compose -f infra/docker-compose.yml stop app-prod`), then:

    docker compose -f infra/docker-compose.yml exec -T db-prod \
      sh -c 'pg_restore --clean --if-exists --no-owner -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
      < .ai-setup/backups/prod-<time>-<sha>.dump

Then start `app-prod` again and run `pnpm pipeline status`. A failed deploy prints this command with the right file.

## Look around
- `pnpm pipeline status`: containers, image tags and health for every environment.
- `column -t -s $'\t' .ai-setup/deploys.tsv`: deploy history.
- Test hook: `HOURGLASS_DEPLOY_FAIL_AT=<build|test|rehearsal|backup|prod>` fails the run right after that step's work.
