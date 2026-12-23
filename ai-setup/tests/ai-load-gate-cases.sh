#!/usr/bin/env bash
# Cases for the host-load gate (class host-overload-test-run): real node processes against a fixture project
# whose paths contain a space. Prints ok/FAIL per case and exits 1 on any FAIL. Unit cases: ai-load-gate-unit.cjs.
# `--proof <project-dir>` is the pre-merge proof: it installs the preload into an isolated state dir with a threshold
# that always refuses, runs the project's `pnpm pipeline ci` under it, and exits with its status.
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/.." && pwd)
bin=$root/bin/ai-load-gate
tmp=$(cd "$(mktemp -d "${TMPDIR:-/tmp}/ai-load-gate-cases.XXXXXX")" && pwd -P)
trap 'rm -rf "$tmp"' EXIT

if [ "${1:-}" = "--proof" ]; then
  project=$(cd "${2:?usage: $0 --proof <project-dir>}" && pwd)
  XDG_STATE_HOME=$tmp/state "$bin" --node-options >"$tmp/nopt" || exit 1
  mkdir -p "$tmp/state/ai-setup/load-gate"
  echo '{"maxLoadAvg":0.0001}' > "$tmp/state/ai-setup/load-gate/config.json"
  echo "proof: threshold forced to 0.0001 through the host override in $tmp/state; NODE_OPTIONS=$(cat "$tmp/nopt")"
  cd "$project" && NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }$(cat "$tmp/nopt")" XDG_STATE_HOME=$tmp/state pnpm pipeline ci
  code=$?
  echo "proof: pnpm pipeline ci exited $code; load-gate events:"
  cat "$tmp/state/ai-setup/load-gate/events.jsonl" 2>/dev/null || echo "(none)"
  exit $code
fi

fail=0
row() { if [ "$1" = 0 ]; then printf 'ok    %s\n' "$2"; else printf 'FAIL  %s\n' "$2"; [ -n "${3:-}" ] && printf '      %s\n' "$3"; fail=1; fi; }
has() { case "$1" in *"$2"*) return 0 ;; *) return 1 ;; esac; }

node "$here/ai-load-gate-unit.cjs" "$root" || fail=1

proj="$tmp/my project"; home="$tmp/my state"; sdir="$home/ai-setup/load-gate"
mkfix() {
  local d=$1
  mkdir -p "$d/node_modules/vitest/dist" "$d/node_modules/@playwright/test" "$d/node_modules/notarunner" "$d/node_modules/.bin" "$d/scripts" "$d/.ai-setup"
  printf '{"name":"vitest","version":"0.0.0","bin":{"vitest":"./vitest.mjs"}}\n' > "$d/node_modules/vitest/package.json"
  printf '#!/usr/bin/env node\nconsole.log("VITEST RAN " + process.argv.slice(2).join(" "));\n' > "$d/node_modules/vitest/vitest.mjs"
  cp "$d/node_modules/vitest/vitest.mjs" "$d/node_modules/vitest/renamed.mjs"
  printf '#!/usr/bin/env node\nconsole.log("WORKER RAN");\n' > "$d/node_modules/vitest/dist/worker.js"
  printf '{"name":"@playwright/test","version":"0.0.0","bin":{"playwright":"./cli.js"}}\n' > "$d/node_modules/@playwright/test/package.json"
  printf '#!/usr/bin/env node\nconsole.log("PW RAN " + process.argv.slice(2).join(" "));\n' > "$d/node_modules/@playwright/test/cli.js"
  printf '{"name":"notarunner","version":"0.0.0"}\n' > "$d/node_modules/notarunner/package.json"
  printf '#!/usr/bin/env node\nconsole.log("NOT A RUNNER");\n' > "$d/node_modules/notarunner/bin.js"
  chmod +x "$d"/node_modules/vitest/*.mjs "$d/node_modules/@playwright/test/cli.js" "$d/node_modules/notarunner/bin.js"
  ln -sf ../vitest/vitest.mjs "$d/node_modules/.bin/vitest"
  ln -sf ../@playwright/test/cli.js "$d/node_modules/.bin/playwright"
  ln -sf node_modules/vitest/vitest.mjs "$d/link.mjs"
  printf '#!/bin/sh\nnode node_modules/vitest/vitest.mjs run\n' > "$d/run.sh"
  printf '{"name":"fixture","private":true,"scripts":{"test":"vitest run","t":"vitest run","test:unit":"vitest run","u":"sh -c '"'"'node node_modules/vitest/vitest.mjs'"'"'","pipeline":"node scripts/pipeline.mjs"}}\n' > "$d/package.json"
  printf 'import { spawnSync } from "node:child_process";\nconst r = process.argv[2] === "deploy" ? spawnSync("node_modules/.bin/playwright", ["test"], { stdio: "inherit" }) : spawnSync("pnpm", ["test"], { stdio: "inherit" });\nprocess.exit(r.status ?? 1);\n' > "$d/scripts/pipeline.mjs"
  printf 'import { spawnSync } from "node:child_process";\nprocess.exit(spawnSync("pnpm", ["test"], { stdio: "inherit" }).status ?? 1);\n' > "$d/scripts/other.mjs"
}
setcfg() { # setcfg <dir> <maxLoadAvg> [stopGate]
  printf '{"maxLoadAvg":%s%s}\n' "$2" "${3:+,\"stopGate\":\"$3\"}" > "$1/.ai-setup/config.json"
}
mkfix "$proj"
nopt=$(XDG_STATE_HOME=$home "$bin" --node-options) || { echo "FAIL  --node-options"; exit 1; }
deny=0.0001 allow=1e9

# x <cmd>: run in the fixture with the preload; xn <cmd>: same without NODE_OPTIONS. Sets out err code.
x() { out=$(cd "$proj" && env NODE_OPTIONS="$nopt" XDG_STATE_HOME="$home" bash -c "$1" 2>"$tmp/err"); code=$?; err=$(<"$tmp/err"); }
xn() { out=$(cd "$proj" && env -u NODE_OPTIONS XDG_STATE_HOME="$home" bash -c "$1" 2>"$tmp/err"); code=$?; err=$(<"$tmp/err"); }
detail() { printf 'code=%s out=%s err=%s' "$code" "$(printf %s "$out" | head -c 150)" "$(printf %s "$err" | head -c 300)"; }
refused() { # refused <label> <cmd>
  x "$2"; local ok=0
  [ "$code" = 75 ] && has "$err" "ai-load-gate: refused" && has "$err" "1-min load" && has "$err" "maxLoadAvg 0.0001" && has "$err" 'pnpm pipeline ci' && ! has "$out" "RAN" || ok=1
  row $ok "refused (75): $1" "$(detail)"
}
ran() { # ran <label> <cmd> <marker>
  x "$2"; local ok=0
  [ "$code" = 0 ] && has "$out" "$3" && ! has "$err" "refused" || ok=1
  row $ok "runs: $1" "$(detail)"
}
quiet() { # quiet <label> <cmd> <expected stdout>: nothing added to stdout or stderr
  x "$2"; local ok=0
  [ "$code" = 0 ] && [ "$out" = "$3" ] && [ -z "$err" ] || ok=1
  row $ok "silent: $1" "$(detail)"
}

setcfg "$proj" "$deny"
while IFS='|' read -r label cmd; do refused "$label" "$cmd"; done <<'EOF'
pnpm test|pnpm test
pnpm t (alias of test)|pnpm t
pnpm run t|pnpm run t
pnpm run test:unit|pnpm run test:unit
npm run t|npm run t
pnpm run u (sh -c node path)|pnpm run u
npx vitest run|npx vitest run
pnpm exec vitest run|pnpm exec vitest run
.bin/vitest|./node_modules/.bin/vitest run
node vitest.mjs|node node_modules/vitest/vitest.mjs run
renamed entry file|node node_modules/vitest/renamed.mjs run
symlinked entry file|node ./link.mjs run
shell script|bash run.sh
pnpm exec playwright test|pnpm exec playwright test
.bin/playwright test|./node_modules/.bin/playwright test
EOF

# The same matrix without the preload runs, so the preload is the only thing that stops it.
for c in 'pnpm test' 'node node_modules/vitest/renamed.mjs run' 'node ./link.mjs run' 'bash run.sh' 'pnpm exec playwright test'; do
  xn "$c"; ok=0; [ "$code" = 0 ] && has "$out" "RAN" || ok=1; row $ok "bypass control (no preload) runs: $c" "$(detail)"
done

setcfg "$proj" "$allow"
ran "below the threshold: pnpm test" "pnpm test" "VITEST RAN"
ran "below the threshold: npx vitest run" "npx vitest run" "VITEST RAN"
ran "below the threshold: pnpm exec playwright test" "pnpm exec playwright test" "PW RAN"

setcfg "$proj" "$deny"
ran "CI slot: node scripts/pipeline.mjs ci" "node scripts/pipeline.mjs ci" "VITEST RAN"
ran "CI slot: pnpm run pipeline ci" "pnpm run pipeline ci" "VITEST RAN"
ran "CI slot: pnpm run pipeline deploy (playwright smoke)" "pnpm run pipeline deploy" "PW RAN"
refused "pipeline preview is not a CI subcommand" "node scripts/pipeline.mjs preview"
refused "a script named other.mjs ci" "node scripts/other.mjs ci"
refused "a shell wrapper that only mentions the CI path" "bash -c 'echo scripts/pipeline.ts ci; npx vitest run'"

# Non-test commands and info flags add nothing to stdout or stderr, even with the gate set to refuse everything.
quiet "node -e" "node -e 'console.log(1)'" 1
quiet "node -e with a user argument" "node -e 'console.log(1)' foo" 1
quiet "node -e with a runner path as the user argument" "node -e 'console.log(1)' node_modules/vitest/vitest.mjs" 1
quiet "stdin script" "echo 'console.log(1)' | node - x" 1
quiet "node -p" "node -p 1" 1
quiet "non-runner package --version" "node node_modules/notarunner/bin.js --version" "NOT A RUNNER"
quiet "vitest --version" "node node_modules/vitest/vitest.mjs --version" "VITEST RAN --version"
quiet "playwright --version" "node node_modules/@playwright/test/cli.js --version" "PW RAN --version"
quiet "playwright install" "node node_modules/@playwright/test/cli.js install" "PW RAN install"
x "node -e \"require('child_process').fork('node_modules/vitest/dist/worker.js')\""
ok=0; [ "$code" = 0 ] && has "$out" "WORKER RAN" && [ -z "$err" ] || ok=1; row $ok "workers (IPC children) are not gated" "$(detail)"

# Host kill switch and override: reach every session on its next runner start; read only for runners.
mkdir -p "$sdir"; touch "$sdir/disabled"
x "pnpm test"; ok=0; [ "$code" = 0 ] && has "$out" "VITEST RAN" && has "$err" "disabled by" || ok=1; row $ok "kill switch: a refused run is allowed" "$(detail)"
grep -q '"event":"disabled"' "$sdir/events.jsonl" 2>/dev/null; row $? "kill switch: events.jsonl has a disabled line"
quiet "kill switch: node -e stays silent" "node -e 'console.log(1)'" 1
rm -f "$sdir/disabled"
refused "kill switch removed" "pnpm test"
grep -q '"event":"deny"' "$sdir/events.jsonl" 2>/dev/null; row $? "events.jsonl has a deny line"
setcfg "$proj" "$allow"; echo '{"maxLoadAvg":0.0001}' > "$sdir/config.json"
x "pnpm test"; ok=0; [ "$code" = 75 ] && has "$err" "from host override" && has "$err" "$sdir/config.json" || ok=1; row $ok "host override beats the project value and is named" "$(detail)"
rm -f "$sdir/config.json"; ran "host override removed" "pnpm test" "VITEST RAN"

# Preload copy and env line.
a=$(XDG_STATE_HOME=$home "$bin" --node-options); b=$(XDG_STATE_HOME=$home "$bin" --node-options)
[ "$a" = "$b" ] && [ "$a" = "$nopt" ]; row $? "--node-options is idempotent"
par="$tmp/par"; mkdir -p "$par"
for i in 1 2 3 4 5; do (XDG_STATE_HOME="$tmp/pstate" "$bin" --node-options > "$par/$i" 2>"$par/$i.err"; echo $? >> "$par/$i.code") & done; wait
ok=0; [ "$(cat "$par"/*.code | sort -u | tr -d '\n')" = 0 ] && [ "$(cat "$par"/[0-9] | sort -u | wc -l | tr -d ' ')" = 1 ] && [ ! -s "$par/1.err" ] || ok=1
row $ok "--node-options 5x in parallel: same path, no failure"
line=$(XDG_STATE_HOME=$home "$bin" --env-line); path=${nopt#--require \"}; path=${path%\"}
for sh in sh zsh; do
  command -v "$sh" >/dev/null || continue
  got=$(NODE_OPTIONS="--max-old-space-size=1" "$sh" -c "$line; $line; printf %s \"\$NODE_OPTIONS\"" 2>"$tmp/err")
  n=$(printf %s "$got" | grep -o "preload.cjs" | wc -l | tr -d ' ')
  [ "$n" = 1 ] && has "$got" "--max-old-space-size=1" && [ -z "$(<"$tmp/err")" ]; row $? "env line twice in $sh: preload once, preexisting value kept"
done
fresh="$tmp/fresh"; line2=$(XDG_STATE_HOME=$fresh "$bin" --env-line); rm -rf "$fresh"/ai-setup/load-gate/*/
for sh in sh zsh; do
  command -v "$sh" >/dev/null || continue
  got=$(env -u NODE_OPTIONS "$sh" -c "$line2; node -e 'console.log(1)'; printf '%s' \"\$NODE_OPTIONS\"" 2>"$tmp/err"); code=$?
  n=$(grep -c "preload missing" "$tmp/err")
  [ "$code" = 0 ] && [ "$got" = 1 ] && [ "$n" = 1 ] && ! has "$got" "--require"; row $? "missing preload in $sh: node still works, one warning, no --require" "got=$got err=$(head -c 200 "$tmp/err")"
done

# Hooks: ai-session-start writes the line; ai-stop-gate skips under load.
repo="$tmp/hook repo"; mkdir -p "$repo" && git -C "$repo" init -q && mkfix "$repo" && setcfg "$repo" "$allow" "false"
git -C "$repo" checkout -q -b t/x
envf="$tmp/envfile"; : > "$envf"
printf '{"cwd":"%s"}' "$repo" | CLAUDE_ENV_FILE="$envf" XDG_STATE_HOME="$home" "$root/bin/ai-session-start" >/dev/null 2>&1
grep -qF "$path" "$envf"; row $? "ai-session-start (project dir) writes the env line"
multi="$tmp/multi"; mkdir -p "$multi/projects/a/.ai-setup" "$multi/projects/b/.ai-setup" && git -C "$multi" init -q
echo '{}' > "$multi/projects/a/.ai-setup/config.json"; echo '{}' > "$multi/projects/b/.ai-setup/config.json"
: > "$envf"; printf '{"cwd":"%s"}' "$multi" | CLAUDE_ENV_FILE="$envf" XDG_STATE_HOME="$home" "$root/bin/ai-session-start" >/dev/null 2>&1
grep -qF "$path" "$envf"; row $? "ai-session-start (repo root with several projects) writes the env line"
msg=$(printf '{"cwd":"%s"}' "$repo" | env -u CLAUDE_ENV_FILE XDG_STATE_HOME="$home" "$root/bin/ai-session-start" 2>&1 >/dev/null); c=$?
[ "$c" = 0 ] && has "$msg" "ai-load-gate: not installed"; row $? "ai-session-start without CLAUDE_ENV_FILE continues and says so" "$msg"

stop() { printf '{"cwd":"%s","session_id":"s1"}' "$repo" | env XDG_STATE_HOME="$home" "$root/bin/ai-stop-gate" 2>"$tmp/err" >/dev/null; code=$?; err=$(<"$tmp/err"); }
setcfg "$repo" "$deny" "pnpm test"
stop; [ "$code" = 0 ] && has "$err" "skipped (host overloaded)"; row $? "stop gate: skipped while the host is overloaded" "code=$code err=$err"
setcfg "$repo" "$allow" "false"
stop; [ "$code" = 2 ] && has "$err" "stop gate failed"; row $? "stop gate: a failing gate under the threshold still blocks (exit 2)" "code=$code err=$err"
rm -rf "$repo/.ai-setup/.state"
setcfg "$repo" "$allow" "pnpm test"
stop; [ "$code" = 0 ]; row $? "stop gate: a passing gate under the threshold passes" "code=$code err=$err"

# Overhead of the preload on a plain node call (informational): 40 interleaved pairs, medians.
node - "$path" <<'JS'
const { spawnSync } = require("node:child_process");
const time = (args) => { const s = process.hrtime.bigint(); spawnSync("node", args); return Number(process.hrtime.bigint() - s) / 1e6; };
const without = [], withGate = [];
for (let i = 0; i < 40; i++) { without.push(time(["-e", "1"])); withGate.push(time(["--require", process.argv[2], "-e", "1"])); }
const med = (a) => a.sort((x, y) => x - y)[a.length >> 1];
console.log(`info  node -e 1 median of 40: ${med(without).toFixed(1)} ms without the preload, ${med(withGate).toFixed(1)} ms with it (delta ${(med(withGate) - med(without)).toFixed(1)} ms)`);
JS
exit $fail
