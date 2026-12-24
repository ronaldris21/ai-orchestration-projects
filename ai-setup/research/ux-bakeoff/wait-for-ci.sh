#!/bin/bash
# Return once no full CI (`pnpm pipeline ci` or `pnpm run pipeline ci …`) is running a stage. A run that only waits for its CI slot has no pnpm child, so it doesn't count.
# Usage: wait-for-ci.sh [max-minutes, default 60]   Exit 1 when the time runs out.
busy() { for p in $(pgrep -f 'scripts/pipeline.ts ci( |$)'); do pgrep -P "$p" -f 'pnpm[^ ]* run ' >/dev/null && return 0; done; return 1; }
end=$(( $(date +%s) + ${1:-60} * 60 )); clear=0
while [ "$(date +%s)" -lt $end ]; do
  if busy; then clear=0; else clear=$((clear + 1)); [ $clear -ge 2 ] && exit 0; fi
  sleep 5
done
echo "a full CI is still running" >&2; exit 1
