# Continuous deploy

Each environment runs the tip of its branch. A merge into a branch redeploys that branch's environment, and nobody runs a deploy step by hand.

| branch | environment | app | database |
|---|---|---|---|
| `dev` | development | `app-dev` → :3000 | `db-dev` |
| `testing` | testing | `app-test` → :3100 | `db-test` |
| `main` | production | `app-prod` → :3200, opened as http://hourglass.localhost:3200 (CLK-181) | `db-prod` |

This map is fixed in `scripts/lib/cd/plan.ts` (`PAIRS`). CD never takes a branch or environment name from input.

## How it works today (local)

- `pnpm pipeline cd-once` (the same as `pnpm run pipeline cd --once`) runs one pass:
  1. `git fetch origin`.
  2. For each pair, it compares `origin/<branch>` with the `version` from the environment's `/api/health`.
  3. When they differ, it checks the tip out into that environment's dedicated worktree. The worktrees live under `~/.local/state/hourglass-cd/` (or `$HOURGLASS_CD_HOME`), never in the main checkout. The checkout is detached at the tip, which CLK-2's gate accepts when it equals the `origin/<branch>` tip. Everything untracked except `node_modules` is cleaned. Then it deploys.
  4. It checks that `/api/health` now reports the tip.
- The deploy itself depends on the environment:
  - **Testing and production** run `pnpm run pipeline deploy --env <env>` (CLK-2) inside that worktree. That is the deploy code of the commit being shipped, with every gate CLK-2 has: clean pushed tip, build, regression (the full e2e suite on the release image, before testing is touched), test, backup, rehearsal, migrate, swap, smoke and auto-rollback. CD adds no shortcut: if the gate refuses, that is the commit's failed attempt. CD runs the deploy without any `HOURGLASS_*` variable, so CLK-2's test hooks can never reach production.
  - **Development** runs `deployDevelopment` (`scripts/lib/cd/develop.ts`), pinned to APP_ENV=development. It builds `hourglass:<sha12>`, migrates `db-dev` with that commit's migrator, applies db-dev's memory limit live (`docker update`, skipped with a log line when unsafe), recreates `app-dev` from `infra/docker-compose.app-dev.yml`, and waits until :3000 reports the commit.
- `pnpm pipeline cd` runs the same pass every 60 s while holding the `cd` lock, so only one CD runs at a time. The lock is a Postgres advisory lock (`scripts/lib/lock.ts`), so a crashed holder can't leave it stuck.
- **A lost cd lock is retaken (CLK-233).** The loop does not exit when it loses the lock (host sleep/wake, a Postgres restart, 10 s with no answer). It waits 0.5 to 1 s, doubling to 15 to 30 s with jitter, takes the lock again and runs a pass at once; every retry is logged with its reason (`cd lock: retry 2 in 4.0s: connect ECONNREFUSED`). While it waits, `pnpm pipeline status` reads `cd: none live`. It exits (code 75) only when another live cd loop holds the lock, and says which (`another cd loop holds the cd lock: hglock cd loop pid=… (backend …, since …); exiting`). Its own half-closed session and a `--once` / `deploy-dev` run are waited out. The loop and one-shot runs tell each other apart by the session name Postgres reports: `hglock cd loop pid=…` and `hglock cd once pid=…`.
- **A cycle never changes anything without the lock.** Before each deploy `runCycle` calls the strict `lock.assertHeld`, and the development deploy calls it again before migrate, memory and swap. A lost lock ends the pass with the outcome `lost`: it is not an attempt, it is never written to `deploys.tsv`, and the next pass (on the retaken lock) deploys the same tip. A testing or production deploy already running finishes under its own `deploy` lock. `git fetch` runs async and is tried 3 times with backoff, so a DNS blip is a log line, not a failed cycle.
- **One attempt per commit per environment.** A failed attempt notifies the team through `ai-setup/bin/notify`, else `ai-notify`, and always prints a loud stderr line. CD then leaves that commit alone. It deploys again only for a new commit, `--retry`, `--unpin`, or a manual deploy. When CLK-2's deploy lock is busy (exit 75), that pass doesn't count as an attempt.
- **A rollback pins the environment.** CD reads CLK-2's `rollback` rows in `deploys.tsv`. After `pnpm pipeline rollback` takes production from X back to W, CD won't deploy X again, nor any commit already rolled back or failed on that environment; `--retry` doesn't change that. The first pass that holds a tip back records a `pinned` row and notifies "production pinned after rollback" once. CD resumes when `main` moves to a new commit, or when a human runs `pnpm run pipeline cd --unpin <env>`. A rollback that did not succeed (for example, it swapped app-prod and then failed health or smoke, leaving production on the target image) pins harder: CD stays off that environment whatever the tip, until `--unpin`, because the operator owns production until the rollback is sorted out. An unpin clears the environment's earlier rollbacks and failed attempts, takes no lock, and a running loop picks it up on its next pass.
- **Manual testing deploys don't stick.** CD treats any commit on :3100 other than the `testing` tip as drift. A manual `pnpm run pipeline deploy --allow-branch` on testing is overwritten on the next pass (within 60 s) while the loop runs. Check `pnpm pipeline status` first: its `cd:` line shows the live CD run (`cd: loop pid N since T → development`, or `cd: none live`) and which environments it targets, so a loop started with `--only development` leaves testing alone. A loop started before CLK-168 doesn't write that record and reads as none live until it is restarted. Stop the loop (`pnpm pipeline cd:uninstall`) to keep a branch on testing.
- **Dry run**: `pnpm run pipeline cd --once --dry-run [--only <env>]` prints each environment's served commit, tip, action (DEPLOY / skip / PINNED) and reason. It changes nothing: no fetch (the plan uses origin as of the last fetch), no lock, deploy, record or notification.
- **Records**: every attempt is a `cd-<env>` row in the gitignored `.ai-setup/deploys.tsv`, in CLK-2's columns. CLK-2's parser skips these rows, so they never affect its rollback history. Each deploy writes a masked log to `.ai-setup/runs/cd/`.
- `pnpm pipeline status` shows each environment's tip, its deployed commit, and whether it is up to date, BEHIND by N commits, DIFFERENT or DOWN, plus PINNED after a rollback, and a `cd:` line for the live CD run (CLK-168). A CD run (the loop, `--once` or `deploy-dev`) writes `{pid, host, mode, targets, startedAt}` to `.ai-setup/runs/cd/cd-live.json` while it holds the `cd` lock and removes it on exit; a file from a dead pid or another host reads as none live.
- **Manual development deploy**: `pnpm run pipeline deploy-dev [--sha <commit on origin/dev>]`.
- **Keep it running**: `pnpm pipeline cd:install` installs a per-user launchd agent (`dev.hourglass.cd`, KeepAlive, logs to `.ai-setup/runs/cd/launchd.log`). `pnpm pipeline cd:uninstall` removes it. Add `--dry-run` with `pnpm run pipeline cd:install --dry-run`, which writes and lints the plist without loading it. Install from the main checkout. The command refuses worktree slots, because a slot can be reset to another branch under the agent.
- `pnpm dev` (local hacking) runs on :3001, since `app-dev` owns :3000.

## Moving it to an external CI/CD

The deploy logic stays in `scripts/pipeline.ts` and `scripts/lib/`. Only the pieces around it change.

| piece | local today | external (GitHub Actions or CodeBuild + Terraform + ECS, or Vercel) |
|---|---|---|
| **Trigger** | The launchd agent runs `pnpm pipeline cd`, which polls `origin` every 60 s. | A workflow `on: push` to `dev`, `testing` or `main`. Each job checks out the pushed SHA and runs `pnpm run pipeline cd --once --only <env>`, or calls the deploy directly. With Vercel, its Git integration maps branches to environments. |
| **Clean workspace** | One dedicated worktree per environment, detached at the SHA. | The CI runner's fresh checkout at `${{ github.sha }}`. |
| **Artifact registry** | Local Docker images `hourglass:<sha12>`, built once per commit and reused by every environment. | ECR (or GHCR) `hourglass:<sha>`, built once on push to `dev` and promoted by tag, so testing and production never rebuild. Vercel keeps its own build per deployment. |
| **Runtime** | Docker compose services `app-dev`, `app-test` and `app-prod` on one machine. Postgres runs in containers `db-*`. | ECS services, one per environment, defined in Terraform. A deploy updates the task definition's image tag. RDS replaces each `db-*`. On Vercel, the runtime is the Preview and Production deployments plus a managed Postgres. |
| **Secrets** | Gitignored `.env.<env>` files, read by variable name and never printed. CD copies them into its worktrees. | GitHub environment secrets or AWS Secrets Manager / SSM, injected into the task definition. Vercel uses project environment variables. Variable names stay the same. |
| **State** | `.ai-setup/deploys.tsv` (attempts, deploys, rollbacks and pins), `.ai-setup/runs/cd/` (logs) and `.ai-setup/backups/`. | The CI run history and logs. A deploys table (DynamoDB or a Postgres table) holds the one-attempt-per-SHA records. Backups go to RDS snapshots or S3. Terraform state goes in S3 with DynamoDB locking. |
| **Lock** | Postgres advisory locks: `cd` gives a single CD instance, and `deploy` (CLK-2) gives one deploy at a time. | A GitHub Actions `concurrency: deploy-<env>` group (or a CodeBuild/ECS deployment lock), plus the same `deploy` advisory lock on the target database for migrations. |
| **Notify** | `ai-setup/bin/notify` / `ai-notify`, plus stderr. | Workflow failure notifications (Slack or email) on the failed job. |
