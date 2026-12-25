#!/usr/bin/env bash
# Cases for the host-load gate (class host-overload-test-run): real node processes against a fixture project
# whose paths contain a space. Prints ok/FAIL per case and exits 1 on any FAIL. Unit cases: ai-load-gate-unit.cjs.
# `--proof <project-dir>` is the pre-merge proof: it installs the preload into an isolated state dir with a threshold
# that always refuses, runs the project's `pnpm pipeline ci` under it, and exits with its status, or 1 when one of
# that CI's own runs was denied. It prints a second preload, with its own event log, for probes from another shell.
# The cases run a copy of bin/ and lib/ whose `ps` hides other pipelines, so a CI on this machine changes nothing.
# Deploy, rollback and CD are never run, not even against the fixture: scripts/standin.mjs is started as
# `standin.mjs as <args>` and the fake `ps` shows its row as `scripts/pipeline.ts <args>`.
# `--under-a-pipeline` is how the suite starts itself a second time, from below a command line that holds the pipeline
# script's path: it runs only the cases that need the whole ancestry.
# run-all: alone
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/.." && pwd)
bin=$root/bin/ai-load-gate
tmp=$(cd "$(mktemp -d "${TMPDIR:-/tmp}/ai-load-gate-cases.XXXXXX")" && pwd -P)
trap 'rm -rf "$tmp"' EXIT

if [ "${1:-}" = "--proof" ]; then
  project=$(cd "${2:?usage: $0 --proof <project-dir>}" && pwd)
  for s in state outside; do
    XDG_STATE_HOME=$tmp/$s "$bin" --node-options >"$tmp/$s.nopt" || exit 1
    echo '{"maxLoadAvg":0.0001}' > "$tmp/$s/ai-setup/load-gate/config.json"
  done
  echo "proof: probes from a second shell, while this CI is past its queue: cd \"$project\" && NODE_OPTIONS='$(cat "$tmp/outside.nopt")' <command>"
  echo "proof: threshold forced to 0.0001 through the host override in $tmp/state; NODE_OPTIONS=$(cat "$tmp/state.nopt")"
  cd "$project" && NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }$(cat "$tmp/state.nopt")" XDG_STATE_HOME=$tmp/state pnpm pipeline ci
  code=$?
  echo "proof: pnpm pipeline ci exited $code; load-gate events:"
  cat "$tmp/state/ai-setup/load-gate/events.jsonl" 2>/dev/null || echo "(none)"
  if grep -q '"event":"deny"' "$tmp/state/ai-setup/load-gate/events.jsonl" 2>/dev/null; then echo "proof: FAIL, a run of this CI was denied"; code=1; fi
  echo "proof: second-shell events:"
  cat "$tmp/outside/ai-setup/load-gate/events.jsonl" 2>/dev/null || echo "(none)"
  exit $code
fi

fail=0
row() { if [ "$1" = 0 ]; then printf 'ok    %s\n' "$2"; else printf 'FAIL  %s\n' "$2"; [ -n "${3:-}" ] && printf '      %s\n' "$3"; fail=1; fi; }
has() { case "$1" in *"$2"*) return 0 ;; *) return 1 ;; esac; }

node "$here/ai-load-gate-unit.cjs" "$root" || fail=1

grep -q '^const PS = "/bin/ps";' "$root/lib/load-gate/core.cjs"; row $? "the process table is read with an absolute ps, so PATH can't swap it"
mkdir -p "$tmp/setup" && cp -R "$root/bin" "$root/lib" "$tmp/setup/"
# A row of the suite's own ancestry is never dropped: the gate reads a gap as "unknown" and then allows everything. A
# pipeline script it names is renamed instead, so that no caller counts as a pipeline of these cases.
cat > "$tmp/ps.awk" <<'EOF'
{ row[NR] = $0; id[NR] = $1; up[$1] = $2 }
END {
  for (p = suite; p > 1 && !(p in own); p = up[p]) own[p] = 1
  for (i = 1; i <= NR; i++) {
    $0 = row[i]
    if (id[i] in own) { gsub(/scripts\/pipeline\./, "scripts/callers-pipeline."); print; continue }
    if (gap && (/scripts\/standin\.mjs as/ && !/ hold / || /scripts\/pipeline\.mjs ci$/)) continue
    if (/scripts\/pipeline\.ts/) continue
    if (/scripts\/pipeline\.mjs (ci|deploy|cd|preview) (hold|queued)/ && !index($0, mine)) continue
    if (index($0, mine)) sub(/scripts\/standin\.mjs as /, "scripts/pipeline.ts ")
    print
  }
}
EOF
cat > "$tmp/fake-ps" <<EOF
#!/bin/sh
[ -e "$tmp/ps-broken" ] && exit 1
gap=0; [ -e "$tmp/ps-gap" ] && gap=1
/bin/ps "\$@" | /usr/bin/awk -v mine="$tmp" -v gap="\$gap" -v suite=$$ -f "$tmp/ps.awk"
EOF
chmod +x "$tmp/fake-ps"
root=$tmp/setup bin=$tmp/setup/bin/ai-load-gate
sed "s|^const PS = \"/bin/ps\";|const PS = \"$tmp/fake-ps\";|" "$root/lib/load-gate/core.cjs" > "$tmp/core" && mv "$tmp/core" "$root/lib/load-gate/core.cjs"
grep -qF "$tmp/fake-ps" "$root/lib/load-gate/core.cjs"; row $? "cases use the fake process table"
# above: the real rows of this shell and of every process above it.
above() { /bin/ps -ww -Ao pid=,ppid=,command= | awk -v p=$$ '{ up[$1] = $2; line[$1] = $0 } END { for (; p > 1 && p in line && !(p in seen); p = up[p]) { seen[p] = 1; print line[p] } }'; }
kept=$("$tmp/fake-ps" -ww -Ao pid=,ppid=,etime=,command=)
lost=""; for p in $(above | awk '{ print $1 }'); do grep -qE "^ *$p " <<<"$kept" || lost="$lost $p"; done
[ -z "$lost" ]; row $? "the stand-in ps keeps every row of the suite's own ancestry" "lost:$lost"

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
  mkdir -p "$d/node_modules/next/dist/bin" "$d/src"
  printf '{"name":"next","version":"0.0.0","bin":{"next":"./dist/bin/next"}}\n' > "$d/node_modules/next/package.json"
  printf '#!/usr/bin/env node\nconsole.log("NEXT RAN " + process.argv.slice(2).join(" "));\n' > "$d/node_modules/next/dist/bin/next"
  chmod +x "$d/node_modules/next/dist/bin/next"
  ln -sf ../next/dist/bin/next "$d/node_modules/.bin/next"
  touch "$d/src/a.test.ts" "$d/src/b.test.ts" "$d/s"
  chmod +x "$d"/node_modules/vitest/*.mjs "$d/node_modules/@playwright/test/cli.js" "$d/node_modules/notarunner/bin.js"
  ln -sf ../vitest/vitest.mjs "$d/node_modules/.bin/vitest"
  ln -sf ../@playwright/test/cli.js "$d/node_modules/.bin/playwright"
  ln -sf node_modules/vitest/vitest.mjs "$d/link.mjs"
  printf '#!/bin/sh\nnode node_modules/vitest/vitest.mjs run\n' > "$d/run.sh"
  printf '{"name":"fixture","private":true,"scripts":{"test":"vitest run","t":"vitest run","test:unit":"vitest run","u":"sh -c '"'"'node node_modules/vitest/vitest.mjs'"'"'","pipeline":"node scripts/pipeline.mjs","hold":"sleep 300","build":"next build"}}\n' > "$d/package.json"
  cat > "$d/scripts/pipeline.mjs" <<'JS'
import { spawnSync } from "node:child_process";
const [cmd, mode] = process.argv.slice(2);
if (mode === "queued") await new Promise((r) => setTimeout(r, 300000));
process.exit(spawnSync("pnpm", mode === "hold" ? ["run", "hold"] : ["test"], { stdio: "inherit" }).status ?? 1);
JS
  cat > "$d/scripts/standin.mjs" <<'JS'
import { spawnSync } from "node:child_process";
const args = process.argv.slice(3);
const [bin, rest] = args.includes("hold") ? ["pnpm", ["run", "hold"]] : args[0] === "deploy" ? ["node_modules/.bin/playwright", ["test"]] : ["pnpm", ["test"]];
process.exit(spawnSync(bin, rest, { stdio: "inherit" }).status ?? 1);
JS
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
if [ "${1:-}" = "--under-a-pipeline" ]; then
  above | grep -q 'scripts/pipeline\.ts rollback$'; row $? "started below a command line that holds the pipeline script's path"
  refused "pnpm test, below that command line" "pnpm test"
  exit $fail
fi
# The caller is a node process, as a real pipeline is: with its row dropped the ancestry has a gap, and with its row
# read as it stands the run is exempt. Either way nothing would be refused. The command line says `rollback`, not `ci`:
# nothing is run by that name, and nobody on the machine takes it for a CI to wait for.
under=$(node -e 'process.exit(require("node:child_process").spawnSync("bash", [process.argv[1], "--under-a-pipeline"], { stdio: "inherit" }).status ?? 1)' "$here/ai-load-gate-cases.sh" scripts/pipeline.ts rollback 2>&1); code=$?
[ "$code" = 0 ] && has "$under" "ok    started below" && has "$under" "ok    refused (75): pnpm test, below that command line"
row $? "the cases pass when a caller's command line holds the pipeline script's path" "code=$code $(grep '^FAIL' <<<"$under" | tr '\n' ' ')"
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
ran "CI slot: a deploy's row (playwright smoke)" "node scripts/standin.mjs as deploy --env testing '$tmp'" "PW RAN"
refused "pipeline preview is not a CI subcommand" "node scripts/pipeline.mjs preview"
refused "a script named other.mjs ci" "node scripts/other.mjs ci"
refused "a shell wrapper that only mentions the CI path" "bash -c 'echo scripts/pipeline.mjs ci; npx vitest run'"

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

# A running CI (class local-run-host-load): a pipeline process with a stage child. Every process started here is ours.
holds=""
descendants() { local p; for p in $(pgrep -P "$1"); do descendants "$p"; echo "$p"; done; }
stop_hold() { local kids; kids=$(descendants "$1"); kill "$1" $kids 2>/dev/null; wait "$1" 2>/dev/null; }
trap 'for h in $holds; do stop_hold "$h"; done; rm -rf "$tmp"' EXIT
start_pipeline() { # start_pipeline <ci|deploy|cd|preview> <hold|queued>: sets hold; with hold, waits for the stage child
  local script="scripts/pipeline.mjs"
  [ "$1" = deploy ] && script="scripts/standin.mjs as"
  (cd "$proj" && exec env -u NODE_OPTIONS node $script "$1" "$2" "$tmp") >"$tmp/hold.log" 2>&1 &
  hold=$!; holds="$holds $hold"
  [ "$2" = hold ] || { sleep 0.3; return 0; }
  local i c
  for i in $(seq 200); do
    for c in $(pgrep -P "$hold"); do /bin/ps -ww -o command= -p "$c" | grep -q ' run hold$' && return 0; done
    sleep 0.1
  done
  row 1 "fixture pipeline $1 $2 started its stage" "$(cat "$tmp/hold.log")"
}
held() { # held <label> <cmd>: refused because a CI is running
  x "$2"; local ok=0
  [ "$code" = 75 ] && has "$err" "ai-load-gate: refused" && has "$err" "a full CI is running" && ! has "$out" "RAN" || ok=1
  row $ok "held (75): $1" "$(detail)"
}
never_held() { # never_held <state>
  ran "never held, $1: pipeline ci" "node scripts/pipeline.mjs ci" "VITEST RAN"
  ran "never held, $1: pnpm run pipeline ci" "pnpm run pipeline ci" "VITEST RAN"
  local args marker
  while IFS='|' read -r args marker; do ran "never held, $1: a $args row" "node scripts/standin.mjs as $args '$tmp'" "$marker"; done <<'EOF'
deploy --env testing|PW RAN
rollback|VITEST RAN
cd|VITEST RAN
cd --once|VITEST RAN
EOF
}
unit='node node_modules/vitest/vitest.mjs run --project unit src/a.test.ts'
rm -f "$sdir/events.jsonl"

setcfg "$proj" "$allow"
start_pipeline ci hold
never_held "while another CI runs"
[ ! -e "$sdir/events.jsonl" ]; row $? "never held: CI, deploy, rollback and CD wrote no event" "$(cat "$sdir/events.jsonl" 2>/dev/null)"
while IFS='|' read -r label cmd; do held "$label" "$cmd"; done <<'EOF'
pnpm test|pnpm test
renamed vitest|node node_modules/vitest/renamed.mjs run
playwright test|pnpm exec playwright test
pnpm build (next build)|pnpm build
next build with a flag first|./node_modules/.bin/next --no-lint build
two unit files|node node_modules/vitest/vitest.mjs run --project unit src/a.test.ts src/b.test.ts
one file of another project|node node_modules/vitest/vitest.mjs run --project integration src/a.test.ts
a filter that is no file|node node_modules/vitest/vitest.mjs run foo
a filter that is a file without .test.|node node_modules/vitest/vitest.mjs run --project unit s
related|node node_modules/vitest/vitest.mjs related src/a.test.ts
CI=1|CI=1 pnpm test
CI_WORKERS=1|CI_WORKERS=1 pnpm test
CI_PRIORITY=release|CI_PRIORITY=release pnpm test
XDG_STATE_HOME moved|XDG_STATE_HOME=/tmp/x pnpm test
EOF
mkdir -p "$tmp/hijack" && printf '#!/bin/sh\nexit 0\n' > "$tmp/hijack/ps" && chmod +x "$tmp/hijack/ps"
held "a PATH whose ps prints nothing" "PATH='$tmp/hijack':\$PATH pnpm test"
for c in 'node node_modules/vitest/vitest.mjs run' './node_modules/.bin/vitest run' 'node node_modules/@playwright/test/cli.js test' './node_modules/.bin/next build'; do
  x "NODE_CHANNEL_FD=1 $c | cat"; ok=0; has "$err" "ai-load-gate: refused" && ! has "$out" "RAN" || ok=1; row $ok "held with NODE_CHANNEL_FD=1: $c" "$(detail)"
done
ran "one unit file" "$unit" "VITEST RAN"
ran "one unit file with --maxWorkers=2" "$unit --maxWorkers=2" "VITEST RAN"
ran "next dev is not a build" "./node_modules/.bin/next dev" "NEXT RAN dev"
x "pnpm test"
ok=0; has "$err" "pid $hold," && has "$err" "now in hold for " && has "$err" ", up " && has "$err" "ai-load-gate\" --wait" || ok=1; row $ok "the refusal names the pid, age, stage and the wait command" "$(detail)"
grep -q '"event":"deny".*"reason":"ci"' "$sdir/events.jsonl" 2>/dev/null; row $? "events.jsonl has a deny line with reason ci"
out=$(cd "$proj" && XDG_STATE_HOME="$home" "$bin" --check 2>"$tmp/err"); code=$?
[ "$code" = 75 ] && has "$out" "a full CI is running"; row $? "--check exits 75 while a CI runs" "code=$code out=$out"
mkdir -p "$sdir"; touch "$sdir/disabled"; ran "kill switch during a CI" "pnpm test" "VITEST RAN"; rm -f "$sdir/disabled"
setcfg "$repo" "$allow" "touch gate-ran"; rm -rf "$repo/gate-ran" "$repo/.ai-setup/.state"
t0=$SECONDS; stop; took=$((SECONDS - t0))
[ "$code" = 0 ] && [ "$took" -lt 5 ] && has "$err" "a full CI is running" && [ ! -e "$repo/gate-ran" ]; row $? "stop gate: skips during a CI without waiting or running the gate" "code=$code took=${took}s err=$err"
setcfg "$proj" "$deny"
ran "one unit file over the load limit while a CI runs" "$unit" "VITEST RAN"
never_held "over the load limit while another CI runs"
touch "$tmp/ps-broken"; setcfg "$proj" "$allow"
never_held "with a failing ps"
x "node scripts/standin.mjs as deploy --env testing '$tmp'"; has "$err" "ai-load-gate: warning: cannot read process table; allowing"; row $? "a failing ps is loud" "$(detail)"
ran "a failing ps: an outside run is allowed, not guessed" "pnpm test" "VITEST RAN"
rm -f "$tmp/ps-broken"
held "ps works again" "pnpm test"
# A table that lacks a row between the runner and its pipeline: ps exits 0, but that row is dropped.
touch "$tmp/ps-gap"
while IFS='|' read -r label cmd marker; do
  ran "never held, a gap in the table: $label" "$cmd" "$marker"
  has "$err" "ai-load-gate: warning: cannot read process table; allowing"; row $? "a gap is loud: $label" "$(detail)"
done <<EOF
pipeline ci|node scripts/pipeline.mjs ci|VITEST RAN
a deploy row, the runner's parent|node scripts/standin.mjs as deploy --env testing '$tmp'|PW RAN
a rollback row, further up|node scripts/standin.mjs as rollback '$tmp'|VITEST RAN
a cd row, further up|node scripts/standin.mjs as cd '$tmp'|VITEST RAN
EOF
held "a run with its whole ancestry, while others have a gap" "pnpm test"
rm -f "$tmp/ps-gap"
# --wait: held at first, then the CI ends and two clear polls 20 s apart release it.
(cd "$proj" && XDG_STATE_HOME="$home" exec "$bin" --wait) >"$tmp/wait.log" 2>&1 &
waiter=$!; t0=$SECONDS
sleep 2; stop_hold "$hold"
wait "$waiter"; code=$?; took=$((SECONDS - t0))
[ "$code" = 0 ] && [ "$took" -ge 20 ] && head -1 "$tmp/wait.log" | grep -q 'waiting since 2.*a full CI is running' && grep -q 'clear' "$tmp/wait.log"
row $? "--wait says since when and for what, and exits 0 after the CI ends" "code=$code took=${took}s log=$(cat "$tmp/wait.log")"

setcfg "$proj" "$deny"
refused "one unit file over the load limit with no CI" "$unit"
setcfg "$proj" "$allow"
start_pipeline deploy hold
held "a deploy running its own test stage holds others" "pnpm test"
stop_hold "$hold"
for pair in "ci queued" "cd hold" "preview hold"; do
  start_pipeline ${pair% *} ${pair#* }
  ran "pipeline $pair holds nothing: pnpm test" "pnpm test" "VITEST RAN"
  ran "pipeline $pair holds nothing: pnpm build" "pnpm build" "NEXT RAN build"
  stop_hold "$hold"
done
start_pipeline ci hold
held "before the crash" "pnpm test"
kids=$(descendants "$hold"); kill -9 "$hold"; wait "$hold" 2>/dev/null
alive=1; for k in $kids; do kill -0 "$k" 2>/dev/null && alive=0; done
row $alive "crash: the CI's stage child outlives it"
ran "crash: a killed CI holds nothing" "pnpm test" "VITEST RAN"
kill $kids 2>/dev/null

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
