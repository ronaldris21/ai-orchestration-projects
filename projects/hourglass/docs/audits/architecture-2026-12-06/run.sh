#!/bin/sh
# CLK-61: make a throwaway DB on db-dev, migrate it from drizzle/*.sql, seed, EXPLAIN, drop. Never prints env contents.
# Usage: sh run.sh <projects/hourglass path> <output dir>. Needs ~2.5 min and ~0.5 GB in db-dev.
# WARNING: on 2026-12-06 the second run's seed tipped the shared Docker VM into OOM and db-dev restarted
# (finding A1). Check `docker stats` headroom first; db-prod lives in the same VM.
set -eu
P="$1"; OUT="$2"
DB="audit_clk61_$(date +%s)"
cd "$P"
psqlc() { docker compose -f infra/docker-compose.yml exec -T db-dev sh -c "psql -v ON_ERROR_STOP=1 -U \"\$POSTGRES_USER\" -d $1 -q"; }
drop() { echo "drop database if exists \"$DB\" with (force);" | psqlc postgres >/dev/null 2>&1 || true; }
trap drop EXIT INT TERM
echo "create database \"$DB\";" | psqlc postgres
for f in drizzle/0*.sql; do sed 's/--> statement-breakpoint//' "$f" | psqlc "$DB"; done
psqlc "$DB" < "$(dirname "$0")/seed.sql" > "$OUT/seed.log" 2>&1
psqlc "$DB" < "$(dirname "$0")/explain.sql" > "$OUT/explain.log" 2>&1
psqlc "$DB" < "$(dirname "$0")/explain.sql" > "$OUT/explain-warm.log" 2>&1
docker compose -f infra/docker-compose.yml exec -T db-dev sh -c "cat > /tmp/poll.sql" < "$(dirname "$0")/poll.sql"
docker compose -f infra/docker-compose.yml exec -T db-dev sh -c "pgbench -n -c 10 -j 2 -T 20 -f /tmp/poll.sql -U \"\$POSTGRES_USER\" $DB" > "$OUT/pgbench.log" 2>&1
psqlc "$DB" < "$(dirname "$0")/after.sql" > "$OUT/after.log" 2>&1
echo "ok: $DB"
