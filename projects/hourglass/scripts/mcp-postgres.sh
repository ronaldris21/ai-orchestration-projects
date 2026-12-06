#!/usr/bin/env bash
# Launches crystaldba/postgres-mcp (stdio) for one Hourglass environment: dev | test | prod.
# Reads credentials from the main checkout's .env.<env> without printing them. Production runs in restricted
# (read-only) mode: production changes go through migrations in the deploy pipeline.
set -euo pipefail
case "${1:-}" in
  dev)  envf=.env.development; host=db-dev;  mode=unrestricted ;;
  test) envf=.env.testing;     host=db-test; mode=unrestricted ;;
  prod) envf=.env.production;  host=db-prod; mode=restricted ;;
  *) echo "usage: mcp-postgres.sh dev|test|prod" >&2; exit 2 ;;
esac
here="$(cd "$(dirname "$0")" && pwd)"
main=$(dirname "$(git -C "$here" rev-parse --path-format=absolute --git-common-dir)")
file="$main/projects/hourglass/$envf"
[ -f "$file" ] || { echo "missing $file" >&2; exit 1; }
user=$(grep '^POSTGRES_USER=' "$file" | cut -d= -f2-)
pass=$(grep '^POSTGRES_PASSWORD=' "$file" | cut -d= -f2-)
db=$(grep '^POSTGRES_DB=' "$file" | cut -d= -f2-)
export DATABASE_URI="postgresql://$user:$pass@$host:5432/$db"
exec docker run -i --rm --network clockify_default -e DATABASE_URI crystaldba/postgres-mcp --access-mode="$mode"
