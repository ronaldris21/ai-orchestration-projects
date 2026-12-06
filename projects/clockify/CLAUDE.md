# Hourglass: time tracking (Clockify-style)

Hourglass is a time tracker for freelancers and small teams: track time with a timer or manual entries, organize it by client and project, and report on it. It is a functional clone of Clockify under our own brand. Copy behavior and layout patterns, never Clockify's name, logo, illustrations or copy.

**We are a live startup with paying customers in production.** Production data belongs to them. Follow TEAM.md's environment and migration rules without exception.

## Stack
Next.js (App Router, TypeScript, server actions) · Tailwind + shadcn/ui · Postgres 17 · Drizzle ORM + drizzle-kit migrations · better-auth (email + password) · Vitest (unit + integration) · Playwright (e2e) · pnpm.
One Next.js app; there is no separate backend.

## Environments (all local; ports are reserved in the repo-root CLAUDE.md)
| env | app | database container | env file | who changes it |
|---|---|---|---|---|
| development | `pnpm dev` → :3000 | `db-dev` → :54321 | `.env.development` | anyone, reset freely |
| testing | Docker `app-test` → :3100 | `db-test` → :54322 | `.env.testing` | the pipeline. CI makes throwaway DBs here |
| production | Docker `app-prod` → :3200 | `db-prod` → :54323 | `.env.production` | **the deploy pipeline only** |

- Containers: `docker compose -f infra/docker-compose.yml ps`. The databases always run (`restart: unless-stopped`).
- psql into an env without printing secrets: `docker compose -f infra/docker-compose.yml exec db-<dev|test|prod> sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'`.
- Previews and e2e runs use ports 3300–3399 with throwaway databases.

## Commands (introduced by CLK-1 and CLK-2; keep this list true)
- `pnpm dev`: run against development
- `pnpm typecheck` · `pnpm lint` · `pnpm test:unit` · `pnpm test:integration` · `pnpm test:e2e`
- `pnpm db:generate`: new migration from schema changes · `pnpm db:migrate`: apply to `$APP_ENV`
- `pnpm db:seed`: development mock data · `pnpm db:seed:customers`: production customers (idempotent)
- `pnpm pipeline ci | preview | deploy | rollback | status`

## Conventions
- Data access goes through `src/server/` modules that take the caller's workspace from the session. Never trust a workspace ID or user ID from the client.
- Every table holding customer data has `workspace_id`, and every query filters by it.
- Durations are stored as integer seconds, timestamps as `timestamptz` in UTC. Display uses the user's time zone.
- Migrations are committed SQL under `drizzle/`. Never edit one that has been deployed.

## Docs
- `docs/vision.md`: product, customers, scope
- `docs/feature-map.md` / `docs/roadmap.md`: kept by the PM
- Personas for client agents: `.ai-setup/personas/` (plus ai-setup defaults). Persona login emails are listed in `docs/personas.md` once `db:seed:customers` exists. Their shared password is `PERSONA_PASSWORD` in `.env.personas` (gitignored).
