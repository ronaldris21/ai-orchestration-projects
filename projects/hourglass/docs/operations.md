# Operations: deploys, backups, restores, rollbacks

Production (:3200, `db-prod`) holds customer data. It changes only through `pnpm pipeline deploy` and
`pnpm pipeline rollback`. Code: `scripts/lib/deploy/`. Containers: `infra/docker-compose.yml` (`app-test`, `app-prod`
sit behind the `app` profile, so a plain `docker compose up -d` never recreates them). **Never run a plain
`docker compose up -d`: compose recreates every database whose settings differ from that checkout's file, db-prod
included.** The `compose-guard` hook refuses it in agent shells (see "Memory guards").

## Deploy: `pnpm pipeline deploy` / `pnpm pipeline deploy-testing`
Branch flow (TEAM.md): ticket → `dev` → `testing` → `main`. Each env takes only a clean tree whose HEAD (on the branch
or detached) is exactly the `origin/main` tip (`deploy`, steps 1–5) or the `origin/testing` tip (`deploy-testing`, steps
1–2). `--allow-branch` ships any other commit to **testing only**. `pnpm pipeline <name>` takes **no arguments**
(pnpm 12 rejects them), so with flags write `pnpm run pipeline deploy --env testing [--allow-branch]`.

1. **build**: `git archive <sha>` → `docker build -t hourglass:<sha12>`. Reuses the image if that commit was built before.
2. **test**: apply db-test's compose memory limit live (`docker update`, never a restart: the deploy lock and every CI
   database live on db-test; skipped with a warning when db-test uses over 80 % of the new limit), migrate the testing DB, swap `app-test`, wait until `/api/health` reports the new version, run the
   smoke suite (`tests/smoke` from the pinned commit: signed out, read-only) against :3100. On failure `app-test`
   goes back to its previous image (migrations stay: expand-only).
3. **backup**: `pg_dump` production to `.ai-setup/backups/prod-<UTC time>-<sha12>.dump` (gitignored, mode 600,
   `.partial` until complete), with row counts from the same snapshot. Keeps 10; pruned only once step 4 passes.
4. **rehearsal**: restore *that backup file* into `rehearsal_<sha12>_<ms>_<hex>` on the testing server, and require
   its row counts to equal production's (so every backup is proven restorable) → migrate the copy (a second run must
   be a no-op) → no table or row lost → boot the new image on the copy → drop it. Production is untouched so far.
4b. **db** (CLK-68): when `db-prod`'s container settings (memory, `oom_score_adj`, stop grace) differ from compose,
   recreate db-prod alone (`up --no-deps --no-build --pull never --wait db-prod`), after checking its compose project
   (`clockify`), data volume (`clockify_db-prod`) and image (the running one must be the image `postgres:18-alpine`
   is now, or it refuses), a `CHECKPOINT` and the row counts. Afterwards: settings equal compose, same volume, no table
   lost rows (counts logged both ways), app-prod healthy on its current image. Expect 5–15 s of failed DB calls, once.
   Every later deploy finds no drift and skips it. A refusal (project, volume, image, no container, lock lost)
   leaves db-prod untouched, and so does a service with more than one container (a stray `Created` one: a human
   removes it). The `up` itself is not interruptible (bounded by `--wait-timeout 120` and `--timeout 60`): a signal or
   a lost lock waits for it and stops the steps after it. Only a failure after the `up` started brings db-prod up again
   (still holding the lock, preconditions re-checked) and swaps app-prod back; no migration has run, so no restore hint.
5. **prod**: migrate production (`pnpm db:migrate` refuses it), swap `app-prod`, wait for health, smoke-test :3200.
6. **on failure or stop in step 5**: swap `app-prod` back to the previous image and print the restore command. The
   database is **never** restored automatically: expand → migrate → contract keeps the old version working.
7. Every run appends a line to `.ai-setup/deploys.tsv` (time, action, sha, result, duration, previous sha, failed step).

## Race safety
- `deploy` and `rollback` hold one exclusive lock, `deploy` (`scripts/lib/lock.ts`: a Postgres advisory lock on the
  testing server, exactly one holder, freed when the holder exits or dies). A second run exits at once with
  `deploy in progress by <pid> since <time>` (exit 75) and changes nothing.
- A dropped lock connection loses the lock and fires `lock.signal`. `lock.assertHeld()` runs at every step and right
  before the backup, the production migrate and the app-prod swap. A lost lock stops the run like a signal (below).
- The commit is pinned at the start: image, migrations, rehearsal and smoke suite all come from `git archive <sha>`.
- Each rehearsal copy has a unique name, an advisory lock held by its run, and its owner (`pid`, `host`) in its
  database comment (CLK-1's record). The sweep drops a copy only if that lock is free and the owner pid is dead.
- Stopping (SIGINT/SIGTERM/SIGHUP or lock lost; `guard.ts`) is sticky: running children are killed and awaited, and
  nothing new starts (a check right before backup, migrate and swap). A migration in flight commits or rolls back in
  its transaction; the swap then never starts and the old container keeps serving. If the swap had started, app-prod
  is swapped back. Only then is the run recorded, the lock released and the exit non-zero. A 2nd signal only logs.

## Rollback: `pnpm pipeline rollback`
Swaps `app-prod` to the newest successful `origin/main` deploy older than the running one (from `deploys.tsv`,
skipping commits rolled back away from; after a failed deploy, the image it replaced), checks health and smoke.
It never touches the database. Running it again goes one more deploy back. It keeps the current compose settings
(memory, `oom_score_adj`): to undo a memory setting, revert it through dev → testing → main and deploy; the `db` step
recreates db-prod back.

## Memory guards (CLK-68)
All environments share one Docker VM with other containers. A VM-wide OOM picks the process with the highest
`oom_badness` (memory used + `oom_score_adj`); `mem_reservation` (cgroup `memory.low`) only shields page cache.
- **Production**: `db-prod` `oom_score_adj: -900`, `app-prod` `-500`, each with a `mem_reservation`, and **no
  `mem_limit`** (a cap on the production database would cause the kill this prevents). `db-prod` gets them through the
  deploy's `db` step, app-prod at its swap.
- **Development and testing**: `mem_limit` (swap = 2 x limit) on `db-dev`, `db-test`, `app-dev`, `app-test`, so a
  runaway OOMs inside its own cgroup. The apps get them at their next deploy (CD / `deploy --env testing`); `db-test`
  and `db-dev` live, from the testing deploy and CD's development deploy. Their `stop_grace_period` waits for a recreate.
- Values are 2 x the measured peak with floors (`pnpm mem sample --seconds N` writes `.ai-setup/runs/mem/<time>.tsv`).
  `tests/integration/compose-memory.test.ts` holds the rules and the budget (caps ≤ 4.25 GiB, reservations ≤ 1.5 GiB).
- `pnpm mem check`: every running service matches compose, and every db-prod process has its `oom_score_adj`. Exit 1
  on a mismatch. `pnpm mem probe <container>`: a capped throwaway container (256 MiB) where a process with that
  container's `oom_score_adj` holds 140 MiB and a neighbour grows; `victim=B` (exit 0) means protected.
- **A dev/test limit is too low** (OOM kills in `docker logs clockify-db-test-1`): raise it live at once,
  `docker update --memory <bigger> --memory-swap <2x> clockify-db-test-1` (dev/test only), then fix compose in a PR.
- `scripts/compose-guard.ts` (PreToolUse hook in the repo's `.claude/settings.json`) refuses agent shell commands
  that would recreate, stop or remove db-prod: `docker compose up|create|restart|stop|kill|rm|pause` on this project
  with no service, with `db-prod`, or `up app-prod` without `--no-deps`; `docker compose run db-prod` (a second
  Postgres on the live volume; use `exec`) and `run app-prod` without `--no-deps`; any `docker compose down`;
  `docker stop|rm… $(…)` or `| xargs docker stop…` when the command line mentions db-prod; and
  `docker [container] rm|stop|restart|kill|update|pause clockify-db-prod-1`. A `cd <dir>` earlier in the command
  line (or `--project-directory`) counts, so `cd infra && docker compose up -d` is refused too.

## Restore (a human decision, never automatic)
Only for data loss or corruption. Stop writes first (`docker compose -f infra/docker-compose.yml stop app-prod`), then:

    docker compose -f infra/docker-compose.yml exec -T db-prod \
      sh -c 'pg_restore --clean --if-exists --no-owner -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
      < .ai-setup/backups/prod-<time>-<sha>.dump

Then start `app-prod` and check `pnpm pipeline status`. A failed deploy prints this command with the right file.
## Look around
- `pnpm pipeline status`: containers, health, and which commit and branch app-test and app-prod run (with where that
  commit stands on `origin/<branch>`). `column -t -s $'\t' .ai-setup/deploys.tsv`: history, with the branch per run.
- Test hooks (testing with `--allow-branch` only; production and rollback refuse them): `HOURGLASS_DEPLOY_FAIL_AT=<step>`
  fails after that step, `HOURGLASS_DEPLOY_SLOW_PHASE=<phase>` holds one, `HOURGLASS_DEPLOY_BREAK_SMOKE=1` fails the smoke.
  `deploy-phases.test.ts` deploys only to its own `app-ci-*` container; `assertStandalone` refuses app-test and app-prod.
