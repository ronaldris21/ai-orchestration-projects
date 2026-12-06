---
id: CLK-1
title: Platform scaffold, test harness and pipeline ci/preview
status: ready
type: chore
sev:
priority: 1
milestone: M0
assignee:
branch:
source: kickoff
---

## Story
As the team, we need a running Next.js app wired to the three local databases, with tests at every level and a fast local CI, so that every later ticket builds on a green, provable base.

## Acceptance criteria
- [ ] Next.js (App Router, TS strict) app at the project root (`projects/clockify/`): Tailwind + shadcn/ui, pnpm, ESLint. `pnpm dev` serves :3000 using `.env.development`.
- [ ] App shell in Clockify's layout pattern, our own brand "Hourglass": a left sidebar with Time tracker, Calendar, Reports, Projects, Clients, Tags, Team and Settings (placeholder pages are fine), a top bar, and a responsive layout.
- [ ] Drizzle + drizzle-kit: `src/db/schema.ts`, committed SQL migrations in `drizzle/`, `pnpm db:generate` and `pnpm db:migrate` (APP_ENV picks the env file). The first migration creates a `app_meta` table (key, value), proving the flow.
- [ ] `GET /api/health` returns `{status, env, version (git sha), db: "ok"}`, and returns 503 when the DB is unreachable.
- [ ] Tests: Vitest unit (`pnpm test:unit`) and integration (`pnpm test:integration`). Integration creates a throwaway database on the testing server (54322), migrates it, and drops it afterwards. Playwright e2e (`pnpm test:e2e`) runs against a preview on a free port in 3300–3399 with its own throwaway database. At least one real test per level.
- [ ] `pnpm pipeline ci` runs typecheck → lint → unit → integration → build → e2e, fails fast, and prints a one-line summary per stage with timings. `pnpm pipeline preview` starts a production build on a free 33xx port with a fresh migrated throwaway DB and prints the URL. `pnpm pipeline status` shows containers, image tags and health for all envs. A single TS (tsx) or bash entry point; no external CI.
- [ ] `Dockerfile` (Next standalone output) builds an image that serves the app given an env file. Prove it runs.
- [ ] `.ai-setup/config.json` `stopGate` is set to the fast checks (typecheck + lint + unit). The project CLAUDE.md commands section matches reality.
- [ ] Secrets stay in `.env.*`. Nothing prints them (the pipeline masks DATABASE_URL in logs).

## Notes
Databases are already running (`infra/docker-compose.yml`). Don't change their ports or credentials. Leave the app containers (app-test, app-prod) to CLK-2.

## Log
- 2026-12-05 21:55 · orchestrator · created at kickoff (M0 tickets are written by the orchestrator; the PM owns everything after).
