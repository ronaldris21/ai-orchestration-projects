---
id: CLK-2
title: Deploy pipeline to testing and production with backups, migration rehearsal and rollback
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
As a startup with customers in production, we need one command that ships `main` safely: test it in testing, prove migrations on a copy of production data, back up production, then swap production, and roll back automatically if anything fails.

## Acceptance criteria
- [ ] Compose services `app-test` (:3100, `.env.testing`) and `app-prod` (:3200, `.env.production`) run the app image tagged with a git SHA (`hourglass:<sha>`), with `restart: unless-stopped`. The app reaches its database container over the compose network.
- [ ] `pnpm pipeline deploy` (from a clean `main`) does, in order, stopping at the first failure:
  1. builds `hourglass:<sha>`;
  2. migrates the testing DB, swaps `app-test` to the new tag, waits for `/api/health`, and runs the e2e smoke suite against :3100;
  3. **rehearsal**: `pg_dump` production → restores into a throwaway `rehearsal_<sha>` DB on the testing server → runs pending migrations on it → runs integration checks against it → drops it;
  4. backs production up to `.ai-setup/backups/prod-<timestamp>-<sha>.dump` (gitignored; keep the last 10);
  5. migrates production, swaps `app-prod` to the new tag, and smoke-tests :3200;
  6. on any failure after step 4: swaps `app-prod` back to the previous tag and reports. It never auto-restores the DB, since expand/contract migrations keep the old version working; the restore command is printed instead;
  7. appends a line to `.ai-setup/deploys.tsv` (time, sha, result, duration).
- [ ] `pnpm pipeline rollback` swaps `app-prod` back to the previous tag (from deploys.tsv) and smoke-tests it.
- [ ] Prove it: one successful deploy of the scaffold, one forced failure in step 2 that leaves production untouched, and one rollback. Paste the outputs.
- [ ] `docs/operations.md`: how deploys, backups, restores and rollbacks work, in under 60 lines.

## Notes
Depends on CLK-1 (app, Dockerfile, migrate script). Builds and deploys run locally; nothing external.

## Log
- 2026-12-05 21:55 · orchestrator · created at kickoff.
