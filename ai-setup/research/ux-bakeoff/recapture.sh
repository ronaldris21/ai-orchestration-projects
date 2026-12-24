#!/bin/bash
# Build one variant with the judging harness laid over it, then capture it. Usage: recapture.sh <slot> <arm> <out>
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); SLOT=$1 ARM=$2 OUT=$3
cd "$SLOT" && git fetch -q origin && git checkout -qf --detach "origin/x/CLK-242-$ARM" || exit 1
git checkout origin/x/CLK-242-judging -- projects/hourglass/scripts/ux-bench.ts projects/hourglass/scripts/lib/ux-bench.ts projects/hourglass/tests/e2e/ux-bench || exit 1
cd projects/hourglass && pnpm install --frozen-lockfile --silent >/dev/null 2>&1
rm -rf .next; "$HERE/wait-for-ci.sh" || exit 1
s=$(date +%s); pnpm build > "$OUT.build.log" 2>&1 || { echo "$ARM build FAILED"; exit 1; }; b=$(date +%s)
"$HERE/wait-for-ci.sh"; pnpm ux-bench --label "judge-$ARM" > "$OUT.bench.log" 2>&1; code=$?; e=$(date +%s)
mkdir -p "$OUT" && cp -R "docs/ux-bench/judge-$ARM/." "$OUT/"
git -C "$SLOT" reset -q --hard && rm -rf "docs/ux-bench/judge-$ARM"
echo -e "$ARM\t$(git rev-parse --short=12 HEAD)\tbuild_s=$((b-s))\tbench_s=$((e-b))\texit=$code\tload=$(sysctl -n vm.loadavg)"
