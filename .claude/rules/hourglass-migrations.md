---
paths: ["projects/hourglass/drizzle/**", "projects/hourglass/src/db/schema/**"]
---
# Migrations (Hourglass): production holds real data
- Expand → migrate → contract, in separate deploys. A migration that is not yet on `origin/main` may only add (tables, nullable columns, indexes). Dropping, renaming or rewriting waits until no running version reads the column. `pnpm migrations` refuses anything else (CLK-52).
- Indexes on existing tables use `CREATE INDEX CONCURRENTLY` in their own migration, so writes are not blocked while the index builds.
- Backfills are their own idempotent step, in batches, and safe to re-run.
- Generate the SQL with `pnpm db:generate --name <slug>` and read it before committing. Never edit a migration that has already been deployed.
- Every query stays scoped by `workspace_id`. A new table carries `workspace_id` with a foreign key and an index that leads with it.
