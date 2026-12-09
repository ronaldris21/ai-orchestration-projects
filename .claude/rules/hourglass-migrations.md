---
paths: ["projects/hourglass/drizzle/**", "projects/hourglass/src/db/schema/**"]
---
# Migrations (Hourglass): production holds real data
- Expand → migrate → contract, in separate deploys. A migration that is not yet on `origin/main` may only add (tables, nullable columns, indexes). Dropping, renaming or rewriting waits until no running version reads the column. `pnpm migrations` refuses anything else (CLK-52).
- Indexes on existing tables are `CREATE [UNIQUE] INDEX CONCURRENTLY IF NOT EXISTS "<name>" ON …` (UNIQUE only when its bare key columns include every primary-key column, CLK-132) alone in a migration whose first line is `-- concurrently: CLK-NN` (recipe: docs/schema-contract.md). `pnpm migrations` refuses a plain `CREATE INDEX` on an existing table.
- Backfills are their own idempotent step, in batches, and safe to re-run.
- Generate the SQL with `pnpm db:generate --name <slug>` and read it before committing. Never edit a migration that has already been deployed.
- Every query stays scoped by `workspace_id`. A new table carries `workspace_id` with a foreign key and an index that leads with it. A platform table that holds no customer data may be exempt when it is listed with a reason in `EXEMPT` in `tests/integration/schema-workspace-id.test.ts` (`login_attempts`: the pre-session login counter, keyed by an email digest).
