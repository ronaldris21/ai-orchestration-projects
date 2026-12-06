# Hourglass: time tracking (Clockify-style)

Hourglass is a time tracker for freelancers and small teams: track time with a timer or manual entries, organize it by client and project, and report on it. It is a functional clone of Clockify under our own brand. Copy behavior and layout patterns, never Clockify's name, logo, illustrations or copy.

**We are a live startup with paying customers in production.** Production data belongs to them. Follow TEAM.md's environment and migration rules without exception.

## Stack
Node 24 (`.nvmrc`; `nvm use`) · Next.js 16 (App Router, TypeScript strict, server actions, standalone output) · Tailwind 4 + shadcn/ui (Base UI) · Postgres 18 · Drizzle ORM + drizzle-kit migrations · better-auth (email + password) · Vitest (unit + integration) · Playwright (e2e) · pnpm.
One Next.js app; there is no separate backend.

## Environments (all local; ports are reserved in the repo-root CLAUDE.md)
| env | app | database container | env file | who changes it |
|---|---|---|---|---|
| development | Docker `app-dev` → :3000 (the `dev` tip, kept there by `pnpm pipeline cd`) | `db-dev` → :54321 | `.env.development` | anyone, reset freely; CD redeploys `app-dev` |
| testing | Docker `app-test` → :3100 | `db-test` → :54322 | `.env.testing` | the pipeline. CI makes throwaway DBs here |
| production | Docker `app-prod` → :3200 | `db-prod` → :54323 | `.env.production` | **the deploy pipeline only** |

- The folder was `projects/clockify` until CLK-53. Runtime identifiers keep the old name on purpose, because production data lives in them: compose project `clockify`, containers `clockify-*`, network `clockify_default`, volumes `clockify_db-*`. Renaming them is its own ops ticket (backup, restore rehearsal, expand/contract).
- Containers: `docker compose -f infra/docker-compose.yml -f infra/docker-compose.app-dev.yml ps` (`app-dev` lives in its own file). The databases always run (`restart: unless-stopped`).
- psql into an env without printing secrets: `docker compose -f infra/docker-compose.yml exec db-<dev|test|prod> sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'`.
- Previews and e2e runs use ports 3300–3399 with throwaway databases.

## Commands (introduced by CLK-1 and CLK-2; keep this list true)
- `pnpm dev`: Next dev server on :3001 (:3000 is `app-dev`), against `db-dev`; Next loads `.env.development` itself, and the script points the auth URLs at :3001
- `pnpm typecheck` · `pnpm lint` · `pnpm test:unit` (pure logic: `src/**/*.test.ts`, `scripts/**/*.test.ts`)
- `pnpm test:integration`: `tests/integration/`, against a throwaway DB on the testing server (made, migrated and dropped by `tests/integration/global-setup.ts`; tests read its URL with `inject("databaseUrl")`)
- `pnpm test:e2e`: Playwright (`tests/e2e/`) against the production build on a free 33xx port with its own throwaway DB. Browser: `PW_EXECUTABLE_PATH`, else the newest Playwright headless shell in the local cache, else installed Google Chrome (nothing is downloaded)
- `pnpm build`: standalone build into `.next/standalone` (DB/auth vars replaced by inert placeholders during the build; no `.env` file is left in the output)
- `pnpm db:generate --name <slug>`: new SQL migration in `drizzle/` from `src/db/schema/index.ts` · `pnpm db:migrate`: apply to `$APP_ENV` (default development) under a Postgres advisory lock. It refuses production: only `pnpm pipeline deploy` migrates production, calling the migrator itself after backup and rehearsal (`HOURGLASS_DEPLOY=1` overrides the refusal; nothing sets it)
- `pnpm migrations`: checks `drizzle/` against the PR's target branch (`origin/dev`, or `BASE_REF`) and against what production runs (`origin/main`) · `pnpm db:rebase-migration`: when a migration number clashes with the target, deletes this branch's own migrations, restores `drizzle/` from the target and regenerates them on top. Refuses anything that is on the target
- `pnpm pipeline ci`: clear `.next/types` and sweep orphaned throwaway DBs → migrations → typecheck → lint → unit → integration → build → e2e. Fails fast, one line per stage, masked logs in `.ai-setup/runs/ci-*/`. The sweep only drops a DB that is older than 2 h, has no open connection, and whose owner process (recorded in `COMMENT ON DATABASE`) is dead. A DB with no owner record is kept for 24 h
- `pnpm pipeline preview`: build, fresh migrated throwaway DB, server on a free 33xx port, prints the URL. Ctrl-C stops the server and drops the DB
- `pnpm pipeline status`: compose containers, `hourglass:*` image tags, DB and app health for every env, and the commit and branch app-test and app-prod run
- `pnpm pipeline deploy`: ship the clean `main` tip (must be on origin/main) to testing, then backup → rehearsal on that backup → production. `pnpm pipeline deploy-testing` (= `pnpm run pipeline deploy --env testing`): ship the clean `testing` tip (must be on origin/testing) to testing only. `pnpm run pipeline deploy --allow-branch` ships any other commit to testing only. `pnpm pipeline rollback`: app-prod back to the previous origin/main deploy. All hold the `deploy` lock; see `docs/operations.md`. `pnpm db:seed` / `pnpm db:seed:customers`: not built yet
- `pnpm pipeline <name>` is pnpm 12's built-in pipeline runner. `pnpm-workspace.yaml` maps each name to a `pipeline:<name>` script that runs `scripts/pipeline.ts`. `pnpm run pipeline <name>` runs the same thing without pnpm's frozen-install step. **`pnpm pipeline <name>` accepts no arguments** (pnpm 12 rejects flags and positionals alike), so every form with arguments is written `pnpm run pipeline <name> …`, e.g. `pnpm run pipeline deploy --env testing`
- `pnpm pipeline cd` (CLK-45, `docs/deploy.md`): continuous deploy. Every 60 s, under the `cd` lock, it deploys each branch tip that its environment doesn't serve yet (`dev`→:3000, `testing`→:3100, `main`→:3200), in a dedicated worktree under `~/.local/state/hourglass-cd/`. One attempt per commit per environment; a failure notifies. A `pnpm pipeline rollback` pins the env: CD won't redeploy the rolled-back (or a failed) commit until the branch moves or `pnpm run pipeline cd --unpin <env>`; a rollback that failed pins the env whatever the tip until `--unpin`. CD overwrites a manual `deploy --allow-branch` on testing. `pnpm pipeline cd-once` (= `pnpm run pipeline cd --once [--only <env>] [--retry] [--dry-run]`) runs one pass; `--dry-run` prints the plan and changes nothing. Testing and production go through `pnpm run pipeline deploy --env <env>` (all CLK-2 gates) in that worktree. `pnpm run pipeline deploy-dev [--sha <commit>]` deploys development by hand. `pnpm pipeline cd:install` / `cd:uninstall` manage the launchd agent (`pnpm run pipeline cd:install --dry-run` only writes and lints the plist). History: `cd-<env>` rows in `.ai-setup/deploys.tsv`; logs: `.ai-setup/runs/cd/`

## Scripts and helpers (`scripts/lib/`)
- `db.ts`: `runMigrations` (advisory lock), `createThrowawayDb` / `createMigratedThrowawayDb` (`ci_<ms>_<hex>` / `preview_<ms>_<hex>` on the testing server, owner pid and host in the DB comment, dropped on exit or signal), `sweepOrphanDbs` (rules in `sweepDecision`)
- `server.ts`: `startStandalone` binds a 3300–3399 port and retries on EADDRINUSE, so the bind decides any race. It also skips ports where something already answers on 127.0.0.1 or ::1. The server gets an explicit minimal env
- `lock.ts`: `withLock(name, async (lock) => …)` / `acquireLock(name)`, a Postgres session advisory lock on the testing server, held on its own connection. Exactly one holder at a time. It is released on `release()` or when the holder dies, so there are no stale locks. **Losing the lock stops the holder.** If the connection closes or errors, or the 2 s heartbeat fails, `lock.signal` aborts and `withLock` rejects with `LockLostError`. **Call `await lock.assertHeld()` right before every irreversible step** (backup, production migrate, container swap). It checks `pg_locks` on the holding session. Pass `lock.signal` to long-running work. `LockBusyError.holder` names the current holder. CLK-2's deploy uses `acquireLock("deploy")` directly, so that after a loss it can still stop its children and swap production back before exiting (`scripts/lib/deploy/guard.ts`). `proc.ts`: `pidAlive`, `HOST`
- `env.ts`: `loadAppEnv`, `readEnvFile`, `maskSecrets` (pass anything you print through it). `cleanup.ts`: run cleanups on SIGINT/SIGTERM
- `Dockerfile`: `docker build --build-arg GIT_SHA=$(git rev-parse --short HEAD) -t hourglass:<sha> .`. The container serves on :3000 and needs a `DATABASE_URL` it can reach. Inside the `clockify_default` network that means `db-<env>:5432`, not `localhost`
- `cd/`: continuous deploy. `plan.ts` holds the pure rules (branch→env map, `decide`, `runCycle`, deploys.tsv rows), unit tested with fakes. `run.ts` holds the wiring and `runPipelineDeploy`, the one call into CLK-2's deploy. `develop.ts` is the development deploy, `worktree.ts` the dedicated worktrees, `launchd.ts` the agent

## Rules and their enforcers
| rule | enforced by | file | see it fail |
|---|---|---|---|
| Only `src/server/`, `src/db/`, `scripts/` and tests import `@/db` | ESLint `no-restricted-imports` for static imports and re-exports, `no-restricted-syntax` for `import()` (`pnpm lint`) | `eslint.config.mjs` | import `@/db/client` from a page under `src/app/` |
| Client components can't import `src/server/` | `import "server-only"` first in every `src/server/*.ts` (`pnpm build`); the header itself is checked by `pnpm test:unit` | `tests/unit/data-access-boundary.test.ts` | import `@/server/health` from a `"use client"` component; or add a server file without the line |
| Every customer table has a non-null `workspace_id` | schema walk over the migrated DB and the Drizzle exports (`pnpm test:integration`) | `tests/integration/schema-workspace-id.test.ts` | add a table without `workspace_id`; exemptions live in `EXEMPT` there, each with a reason |
| Migrations only append to the target branch's history: on a number clash the branch merged second regenerates its migration (`docs/schema-contract.md`). The journal matches the SQL files and snapshots. Deployed migrations (on `origin/main`) are never edited or deleted | `pnpm migrations`, the first `pnpm pipeline ci` stage; fix a clash with `pnpm db:rebase-migration` | `scripts/check-migrations.ts`, `scripts/lib/migrations.ts` | reuse the target's latest migration number; add a `drizzle/*.sql` with no journal entry; edit `drizzle/0000_init_app_meta.sql` |
| A green `pnpm pipeline ci` is recorded per commit: `ok` needs a clean tree, the same HEAD at start and end, and every `CI_STAGES` stage passing. The orchestrator merges on this record, not on pasted output | `pnpm pipeline ci` writes `<main checkout>/projects/hourglass/.ai-setup/runs/ci-sha/<sha>.json` | `scripts/pipeline.ts`, `scripts/lib/ci-record.ts` | run it with an untracked file in the tree (`ok: false`, `clean: false`); `pnpm test:unit` covers the rule |
| Code quality can't get worse: per file, ESLint `complexity` 10, `max-depth` 4, `max-lines-per-function` 80, `max-params` 4 (warnings on `src/**`, tests excluded, on with `QUALITY=1`) and jscpd clones stay at or below `quality-baseline.json`. The baseline only goes down (`pnpm quality --update` refuses a rise). Each release runs `pnpm quality --record` to append a row to `docs/quality-metrics.tsv` | `pnpm quality`, the `quality` stage after `lint` in `pnpm pipeline ci` | `scripts/check-quality.ts`, `scripts/lib/quality.ts`, `quality-baseline.json`, `eslint.config.mjs` | add a function with 11 branches under `src/` (fails naming `file:line`); `pnpm test:unit` covers the compare rule |

## Conventions
- `src/server/` modules take the caller's workspace and user from the session and filter every query by `workspace_id`. Never trust a workspace ID or user ID from the client.
- Durations are stored as integer seconds, timestamps as `timestamptz` in UTC. Display uses the user's time zone.
- Migrations are committed SQL under `drizzle/`. Never edit one that has been deployed.

## Docs
- `docs/vision.md`: product, customers, scope
- `docs/feature-map.md` / `docs/roadmap.md`: kept by the PM
- Personas for client agents: `.ai-setup/personas/` (plus ai-setup defaults). Persona login emails are listed in `docs/personas.md` once `db:seed:customers` exists. Their shared password is `PERSONA_PASSWORD` in `.env.personas` (gitignored).
