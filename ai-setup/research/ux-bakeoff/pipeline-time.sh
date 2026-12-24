#!/bin/bash
# What each variant adds to CI: build, calendar e2e and visual suite, as wall seconds and CPU seconds (CPU barely moves
# when other work shares the machine). Usage: pipeline-time.sh <slot> <out.tsv> <arm>...   Pass a rotated order each round.
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); SLOT=$1 OUT=$2; shift 2
TIMEFORMAT='%R %U %S'
cd "$SLOT" && git fetch -q origin || exit 1
for ARM in "$@"; do
  git -C "$SLOT" reset -q --hard && git -C "$SLOT" checkout -qf --detach "origin/x/CLK-242-$ARM" || exit 1
  cd "$SLOT/projects/hourglass" && pnpm install --frozen-lockfile --silent >/dev/null 2>&1; rm -rf .next
  for STAGE in build e2e visual; do
    case $STAGE in build) CMD="pnpm build";; e2e) CMD="pnpm test:e2e tests/e2e/calendar.spec.ts";; visual) CMD="pnpm test:visual";; esac
    LOG="$OUT.$ARM.$STAGE.log"
    "$HERE/wait-for-ci.sh" || exit 1
    T=$( { time $CMD > "$LOG" 2>&1; echo "code $?" >&2; } 2>&1 | tr '\n' ' ')
    echo -e "$ARM\t$STAGE\t$T\t$(grep -oE '[0-9]+ (passed|failed)' "$LOG" | tr '\n' ' ')\t$(sysctl -n vm.loadavg)" | tee -a "$OUT"
  done
done
git -C "$SLOT" reset -q --hard
