---
paths: ["migrations/**"]
---
<!-- Yours: the folders of your migrations and data model in paths:, the command that writes a migration, the check that refuses an unsafe one. -->
# Migrations: production holds real data
- Expand → migrate → contract, in separate deploys. A migration that is not yet on `origin/main` may only add. Dropping, renaming or rewriting waits until no running version reads the old shape.
- An index on existing data is built in its own migration, in a way that does not block writes.
- Backfills are their own idempotent step, in batches, and safe to re-run.
- Read a generated migration before committing it. Never edit a migration that has already been deployed.
- Where customers share storage, every record carries its customer's key and every query is scoped by it.
