#!/bin/sh
# CLK-69: EXPLAIN of the report queries (Q6, Q8, Q9) on the CLK-61 seed before and after the reports index.
# Makes a throwaway DB on db-dev, applies drizzle/0000-0004 and seed.sql, then VACUUM ANALYZE and EXPLAIN (before.log).
# Then applies drizzle/0005_reports_index.sql with psql in autocommit (CONCURRENTLY cannot run in a transaction), times
# the build, VACUUM ANALYZE and EXPLAIN again (after.log). Drops the DB on exit. Never prints env contents, never uses db-test or db-prod.
# Usage: sh clk69.sh <projects/hourglass path> <output dir>. Needs ~3 min; check `docker stats` for 2 GiB of VM headroom first (finding A1).
set -eu
P="$1"; OUT="$2"
DB="audit_clk69_$(date +%s)"
HERE="$(cd "$(dirname "$0")" && pwd)"
cd "$P"
psqlc() { docker compose -f infra/docker-compose.yml exec -T db-dev sh -c "psql -v ON_ERROR_STOP=1 -U \"\$POSTGRES_USER\" -d $1 -q"; }
drop() { echo "drop database if exists \"$DB\" with (force);" | psqlc postgres >/dev/null 2>&1 || true; }
trap drop EXIT INT TERM
echo "create database \"$DB\";" | psqlc postgres
for f in drizzle/000[0-4]*.sql; do sed 's/--> statement-breakpoint//' "$f" | psqlc "$DB"; done
psqlc "$DB" < "$HERE/seed.sql" > "$OUT/clk69-seed.log" 2>&1
{ echo "select 'time_entries rows: ' || count(*) from time_entries;"; echo "vacuum analyze time_entries;"; } | psqlc "$DB" > "$OUT/clk69-before.log"
psqlc "$DB" < "$HERE/clk69-explain.sql" >> "$OUT/clk69-before.log" 2>&1
{ printf '%s\n' '\timing on' '\echo ### build time of drizzle/0005_reports_index.sql on the full seed'; cat drizzle/0005_reports_index.sql; echo "select pg_size_pretty(pg_relation_size('time_entries_workspace_started_idx')) as new_index_size;"; echo "vacuum analyze time_entries;"; } | psqlc "$DB" > "$OUT/clk69-after.log" 2>&1
psqlc "$DB" < "$HERE/clk69-explain.sql" >> "$OUT/clk69-after.log" 2>&1
echo "ok: $DB"
