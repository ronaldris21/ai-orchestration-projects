#!/usr/bin/env bash
# A git read that fails is never "nothing to check": ai-test-edits, ai-stop-gate, ai-sync-tooling.
# (ai-review-gate, ai-fresh-base and ai-patch-equiv have this in their own cases files.)
# run-all: alone
set -uo pipefail
bin=${1:-$(cd "$(dirname "$0")/.." && pwd)/bin}
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
# Stubs: a git that fails the subcommand in FAIL_GIT, a gh that records its calls, a treehouse, and a claude
# that does nothing (ai-sync-tooling would otherwise update the real plugin).
real=$(command -v git); mkdir -p "$tmp/bin"
cat > "$tmp/bin/git" <<EOF
#!/usr/bin/env bash
for a in "\$@"; do [ "\$a" != "\${FAIL_GIT:-}" ] || { echo "fatal: injected \$a failure" >&2; exit 128; }; done
exec "$real" "\$@"
EOF
printf '#!/bin/sh\necho "$*" >> "%s/gh.log"\necho https://example.invalid/pull/1\n' "$tmp" > "$tmp/bin/gh"
printf '#!/bin/sh\nexit 0\n' > "$tmp/bin/claude"
cat > "$tmp/bin/treehouse" <<EOF
#!/usr/bin/env bash
if [ "\$1" = return ]; then exec "$real" worktree remove --force "\$2"; fi
while [ \$# -gt 0 ]; do case \$1 in --base) base=\$2; shift ;; -b) branch=\$2; shift ;; esac; shift; done
"$real" worktree add -q -b "\$branch" "$tmp/slot" "origin/\$base" >&2 && echo "$tmp/slot"
EOF
chmod +x "$tmp"/bin/*
export PATH="$tmp/bin:$PATH" TREEHOUSE="$tmp/bin/treehouse"

fail=0
ok() { if [ "$1" = 1 ]; then printf 'ok    %s\n' "$2"; else printf 'FAIL  %s: %s\n' "$2" "$(head -3 <<<"$3" | tr '\n' ' ')"; fail=1; fi; }

# --- ai-test-edits
e=$tmp/edits; git init -q -b dev "$e"; mkdir -p "$e/tests" "$e/src"
printf 'expect(1).toBe(1)\nx\n' > "$e/tests/a.test.ts"; cp "$e/tests/a.test.ts" "$e/tests/b c.test.ts"; echo y > "$e/src/y.ts"
{ seq -f 'const value%g = compute()' 1 20; echo 'expect(value1).toBe(1)'; } > "$e/tests/long.test.ts"   # long enough to pair as a rename
git -C "$e" add -A; git -C "$e" commit -qm base
git -C "$e" switch -q -c weak; echo x > "$e/tests/a.test.ts"; git -C "$e" commit -qam weak
git -C "$e" switch -q -c spaced dev; echo x > "$e/tests/b c.test.ts"; git -C "$e" commit -qam weak
edits() { local want=$1 label=$2 dir=$3 br=$4 out rc; shift 4
  git -C "$e" switch -q "$br"; out=$(cd "$e/$dir" && "$bin/ai-test-edits" "$@" 2>&1); rc=$?
  case $want in
    nz) ok "$([ $rc -ne 0 ] && [[ "$out" != *"no existing test"* ]] && echo 1)" "test-edits: $label" "rc=$rc $out" ;;
    *) ok "$([ $rc -eq "$want" ] && echo 1)" "test-edits: $label" "rc=$rc $out" ;;
  esac; }
edits 1  "a removed assertion"                           .   weak   dev...HEAD
edits 1  "the same, run from a subfolder"                src weak   dev...HEAD
edits 1  "a removed assertion in a path with a space"    .   spaced dev...HEAD
edits nz "a range git cannot read"                       .   weak   nosuch...HEAD
FAIL_GIT=diff edits nz "git diff fails"                  .   weak   dev...HEAD
# A moved test is listed by its old name: rename detection would leave it out of both the deleted and the modified list.
# moved <branch> <new path> [line to drop]
moved() { git -C "$e" switch -q -c "$1" dev; git -C "$e" mv tests/long.test.ts "$2"
  [ -z "${3:-}" ] || { grep -vF "$3" "$e/$2" > "$tmp/kept"; cp "$tmp/kept" "$e/$2"; }
  git -C "$e" add -A; git -C "$e" commit -qm "$1"; }
listed() { local label=$1 br=$2 out rc; git -C "$e" switch -q "$br"; out=$(cd "$e" && "$bin/ai-test-edits" dev...HEAD 2>&1); rc=$?
  ok "$([ $rc -eq 1 ] && [[ "$out" == *"deleted test files:"*"  tests/long.test.ts"* ]] && echo 1)" "test-edits: $label" "rc=$rc $out"; }
moved renamed-weak tests/other.test.ts 'expect('; listed "a renamed test with a removed assertion" renamed-weak
moved renamed tests/other.test.ts;                listed "a renamed test" renamed
moved moved-out src/long.ts;                      listed "a test moved out of the test paths" moved-out

# --- ai-stop-gate: with a failing gate command, exit 2 means the gate ran; exit 0 means it was skipped.
project() { git init -q -b "$2" "$1"; mkdir -p "$1/.ai-setup"; echo '{"stopGate":"false"}' > "$1/.ai-setup/config.json"
  printf '.ai-setup/.state/\n' > "$1/.gitignore"; git -C "$1" add -A; git -C "$1" commit -qm base; git -C "$1" switch -q -c t/T-1-x; }
# These rows are about the gate's git reads, so the machine must not decide them: ai-stop-gate skips the gate under load or
# while a full CI runs. A state folder of its own turns the load gate off (the host's limit would override a project's).
mkdir -p "$tmp/state/ai-setup/load-gate"; : > "$tmp/state/ai-setup/load-gate/disabled"
stop() { local want=$1 label=$2 dir=$3 out rc
  out=$(jq -n --arg d "$dir" '{cwd:$d,session_id:"s"}' | XDG_STATE_HOME="$tmp/state" "$bin/ai-stop-gate" 2>&1); rc=$?
  ok "$([ $rc -eq "$want" ] && echo 1)" "stop-gate: $label" "rc=$rc $out"; rm -rf "$dir/.ai-setup/.state"; }
project "$tmp/clean" main; project "$tmp/nomain" dev
stop 0 "clean, nothing ahead of main: skipped"                        "$tmp/clean"
stop 2 "no main branch to compare with: the gate runs"                "$tmp/nomain"
FAIL_GIT=status stop 2 "git status fails: the gate runs"              "$tmp/clean"
FAIL_GIT=--show-current stop 2 "the branch cannot be read: the gate runs" "$tmp/nomain"

# --- ai-sync-tooling: it may merge only after it has read that main brings nothing but tooling.
s=$tmp/sync; git init -q --bare "$tmp/origin.git"; git init -q -b main "$s"; git -C "$s" remote add origin "$tmp/origin.git"
echo base > "$s/README.md"; git -C "$s" add -A; git -C "$s" commit -qm base; git -C "$s" push -q origin main main:dev
mkdir -p "$s/ai-setup" "$s/src"; echo tool > "$s/ai-setup/t"; echo code > "$s/src/app.ts"
git -C "$s" add -A; git -C "$s" commit -qm "tooling and code"; git -C "$s" push -q origin main
sync() { local label=$1 out rc; : > "$tmp/gh.log"; out=$(cd "$s" && "$bin/ai-sync-tooling" dev 2>&1); rc=$?
  ok "$([ $rc -ne 0 ] && [ ! -s "$tmp/gh.log" ] && echo 1)" "sync-tooling: $label" "rc=$rc gh=$(cat "$tmp/gh.log") $out"
  git -C "$s" worktree prune; git -C "$s" for-each-ref --format='%(refname:short)' 'refs/heads/t/*' | xargs -n1 git -C "$s" branch -qD 2>/dev/null
  git -C "$s" push -q -f origin main~1:dev; }
sync "main carries product code: refused"
FAIL_GIT=diff sync "git diff fails: nothing is pushed or merged"

# A script or hook that is new in the sync and matches no riskPaths entry is named, on stdout and in the PR body.
w=$tmp/warn; git init -q --bare "$tmp/warn.git"; git init -q -b main "$w"; git -C "$w" remote add origin "$tmp/warn.git"
mkdir -p "$w/.ai-setup" "$w/ai-setup/bin" "$w/ai-setup/hooks" "$w/ai-setup/tests"
printf '#!/bin/sh\nexit 0\n' > "$w/ai-setup/tests/run-all.sh"; chmod +x "$w/ai-setup/tests/run-all.sh"
echo '{"riskPaths":["ai-setup/bin/listed"]}' > "$w/.ai-setup/config.json"; echo old > "$w/ai-setup/bin/edited"
git -C "$w" add -A; git -C "$w" commit -qm base; git -C "$w" push -q origin main main:dev
echo new > "$w/ai-setup/bin/edited"; echo x > "$w/ai-setup/bin/listed"; echo x > "$w/ai-setup/bin/fresh"; echo x > "$w/ai-setup/hooks/extra"
git -C "$w" add -A; git -C "$w" commit -qm tooling; git -C "$w" push -q origin main
: > "$tmp/gh.log"; out=$(cd "$w" && "$bin/ai-sync-tooling" dev 2>&1); rc=$?
line=$(grep 'not in riskPaths' <<<"$out")
ok "$([ $rc -eq 0 ] && [[ "$line" == *ai-setup/bin/fresh* && "$line" == *ai-setup/hooks/extra* ]] && echo 1)" "sync-tooling: names new unlisted scripts and hooks" "rc=$rc $out"
ok "$([ -n "$line" ] && [[ "$line" != *bin/listed* && "$line" != *bin/edited* ]] && echo 1)" "sync-tooling: not a listed one, nor an edited one" "$line"
ok "$(grep -q 'ai-setup/bin/fresh' "$tmp/gh.log" && echo 1)" "sync-tooling: the PR body says it too" "$(cat "$tmp/gh.log")"

# The tooling tests run on the merged tree before anything is pushed.
s=$tmp/sync2; git init -q --bare "$tmp/origin2.git"; git init -q -b main "$s"; git -C "$s" remote add origin "$tmp/origin2.git"
mkdir -p "$s/projects/demo/.ai-setup" "$s/ai-setup/tests"; echo '{}' > "$s/projects/demo/.ai-setup/config.json"; echo base > "$s/README.md"
git -C "$s" add -A; git -C "$s" commit -qm base; git -C "$s" push -q origin main main:dev
# tooling <exit code|none>: main gets a tooling commit whose run-all.sh exits that way (none: no script).
tooling() { mkdir -p "$s/ai-setup/tests"; echo "$1" > "$s/ai-setup/t"
  [ "$1" = none ] || { printf '#!/bin/sh\npwd >> "%s/runall.log"\nexit %s\n' "$tmp" "$1" > "$s/ai-setup/tests/run-all.sh"; chmod +x "$s/ai-setup/tests/run-all.sh"; }
  git -C "$s" add -A; git -C "$s" commit -qm "tooling $1"; git -C "$s" push -q origin main; }
synced() { : > "$tmp/gh.log"; : > "$tmp/runall.log"; out=$(cd "$s" && "$bin/ai-sync-tooling" dev 2>&1); rc=$?
  pushed=$(git -C "$tmp/origin2.git" for-each-ref --format='%(refname:short)' 'refs/heads/t/*')
  git -C "$s" worktree prune; git -C "$s" for-each-ref --format='%(refname:short)' 'refs/heads/t/*' | xargs -n1 git -C "$s" branch -qD 2>/dev/null; }
for code in none 1 2; do
  tooling "$code"; synced
  ok "$([ $rc -ne 0 ] && [ ! -s "$tmp/gh.log" ] && [ -z "$pushed" ] && [[ "$out" == *"tooling tests did not pass"* ]] && echo 1)" \
    "sync-tooling: run-all.sh $code: nothing is pushed and gh is not called" "rc=$rc gh=$(cat "$tmp/gh.log") pushed=$pushed $out"
done
tooling 0; synced
ok "$([ $rc = 0 ] && grep -q 'pr merge' "$tmp/gh.log" && [ -n "$pushed" ] && [[ "$(cat "$tmp/runall.log")" == */slot/projects/demo ]] && echo 1)" \
  "sync-tooling: green tests in the slot's project folder, then pushed and merged" "rc=$rc ran=$(cat "$tmp/runall.log") $out"
git -C "$s" push -q origin --delete $pushed
# main moves product code into a tooling path: the path it left is product code.
mkdir -p "$s/src"; echo 'export const app = 1' > "$s/src/app.ts"
git -C "$s" add -A; git -C "$s" commit -qm code; git -C "$s" push -q origin main; git -C "$s" push -q -f origin main:dev
git -C "$s" mv src/app.ts ai-setup/app.ts; git -C "$s" commit -qm "code into tooling"; git -C "$s" push -q origin main
synced
ok "$([ $rc -ne 0 ] && [ ! -s "$tmp/gh.log" ] && [ -z "$pushed" ] && [[ "$out" == *"non-tooling changes"*"src/app.ts"* ]] && echo 1)" \
  "sync-tooling: product code moved into a tooling path is not tooling-only" "rc=$rc gh=$(cat "$tmp/gh.log") pushed=$pushed $out"

# A sync that would not leave main's ai-setup/ pushes nothing, and the commands it prints, run as they are from the
# project folder on a new branch from dev, push main's folder.
# refused_sync <label> <words it says> [bash option for the printed commands: -e stops at the first failure]
refused_sync() { local label=$1 words=$2 cmds
  git -C "$tmp/origin2.git" for-each-ref --format='%(refname)' 'refs/heads/t/*' | xargs -n1 git -C "$tmp/origin2.git" update-ref -d
  git -C "$s" fetch -q --prune origin
  synced
  ok "$([ $rc -ne 0 ] && [ ! -s "$tmp/gh.log" ] && [ ! -s "$tmp/runall.log" ] && [ -z "$pushed" ] && [[ "$out" == *"$words"* ]] && echo 1)" \
    "sync-tooling: $label: refused, nothing tested or pushed" "rc=$rc gh=$(cat "$tmp/gh.log") pushed=$pushed $out"
  cmds=$(grep -E '^  git ' <<<"$out")
  # main moves on before the commands are run: they merge the commit whose folder they take, not a newer one.
  echo "$label" > "$s/ai-setup/later"; git -C "$s" add -A; git -C "$s" commit -qm later; git -C "$s" push -q origin main
  git -C "$s" switch -q -c by-hand origin/dev
  (cd "$s/projects/demo" && bash ${3:-} <<<"$cmds") > "$tmp/by-hand.log" 2>&1
  rc=$?
  ok "$([ "$(grep -c . <<<"$cmds")" = 4 ] && [ $rc = 0 ] && git -C "$tmp/origin2.git" diff --quiet "$(git -C "$tmp/origin2.git" merge-base main by-hand)" by-hand -- ai-setup && echo 1)" \
    "sync-tooling: $label: its commands leave main's ai-setup/" "rc=$rc $(tail -3 "$tmp/by-hand.log")"
  git -C "$s" switch -q main; git -C "$s" branch -qD by-hand; git -C "$s" push -q origin :by-hand 2>/dev/null; }
# dev_holds <file> <text>: a tooling file of dev's own.
dev_holds() { git -C "$s" switch -q -c own origin/dev; mkdir -p "$s/ai-setup"; echo "$2" > "$s/ai-setup/$1"
  git -C "$s" add -A; git -C "$s" commit -qm own; git -C "$s" push -q origin own:dev; git -C "$s" switch -q main; git -C "$s" branch -qD own; }
dev_holds own mine
refused_sync "dev has a tooling file of its own" "the merged ai-setup/ is not main's" -e
dev_holds t mine
echo theirs > "$s/ai-setup/t"; git -C "$s" commit -qam theirs; git -C "$s" push -q origin main   # both sides changed it
refused_sync "dev changed a file that main has too" "merge conflicts"

exit $fail
