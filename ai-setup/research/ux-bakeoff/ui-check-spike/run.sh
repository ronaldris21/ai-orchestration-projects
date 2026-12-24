#!/bin/bash
S=<scratch dir>; R=<main checkout>/ai-setup/research/ux-bakeoff; J=$(cat $S/slot-j)
for arm in "$@"; do cd "$J"; git reset -q --hard; git checkout -qf --detach "origin/x/CLK-242-$arm" || exit 1
git checkout origin/x/CLK-242-judging -- projects/hourglass/scripts/lib/ux-bench.ts projects/hourglass/tests/e2e/ux-bench
cd projects/hourglass; pnpm install --frozen-lockfile --silent >/dev/null 2>&1
if [ ! -d "$S/spike/next-$arm" ]; then $R/wait-for-ci.sh 60 || exit 1; rm -rf .next; pnpm build >$S/spike/$arm.build.log 2>&1 || { echo "$arm build failed"; exit 1; }; fi
cp $S/spike/ui-check.mjs $S/spike/spike.ts scripts/; SPIKE_SHOT=$S/spike/$arm pnpm exec tsx scripts/spike.ts > $S/spike/$arm.json 2>$S/spike/$arm.err; echo "$arm exit $?"; rm -f scripts/ui-check.mjs scripts/spike.ts; done
cd "$J"; git reset -q --hard
