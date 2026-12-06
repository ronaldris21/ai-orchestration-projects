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
# `--rm` alone leaks: when the client is SIGKILLed the container keeps running (CLK-67: 63 leaked, 3.4 GiB).
# Each container records its owner (this script's parent, the agent process); every launch removes the
# containers whose owner is gone, so the pool converges whatever earlier runs left behind.
owner=$PPID
docker ps --filter label=hourglass.mcp=1 --format '{{.ID}} {{.Label "hourglass.owner"}}' 2>/dev/null |
  while read -r id pid; do kill -0 "$pid" 2>/dev/null || docker rm -f "$id" >/dev/null 2>&1 || true; done
exec docker run -i --rm --memory 256m --label hourglass.mcp=1 --label "hourglass.owner=$owner" \
  --network clockify_default -e DATABASE_URI crystaldba/postgres-mcp@sha256:dbbd346860d29f1543e991f30f3284bf4ab5f096d049ecc3426528f20b1b6e6b --access-mode="$mode"
