#!/usr/bin/env bash
# A git read that fails is never "nothing to check": ai-test-edits, ai-stop-gate, ai-sync-tooling.
# (ai-review-gate, ai-fresh-base and ai-patch-equiv have this in their own cases files.)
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

# --- ai-stop-gate: with a failing gate command, exit 2 means the gate ran; exit 0 means it was skipped.
project() { git init -q -b "$2" "$1"; mkdir -p "$1/.ai-setup"; echo '{"stopGate":"false"}' > "$1/.ai-setup/config.json"
  printf '.ai-setup/.state/\n' > "$1/.gitignore"; git -C "$1" add -A; git -C "$1" commit -qm base; git -C "$1" switch -q -c t/T-1-x; }
stop() { local want=$1 label=$2 dir=$3 out rc
  out=$(jq -n --arg d "$dir" '{cwd:$d,session_id:"s"}' | "$bin/ai-stop-gate" 2>&1); rc=$?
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
mkdir -p "$w/.ai-setup" "$w/ai-setup/bin" "$w/ai-setup/hooks"
echo '{"riskPaths":["ai-setup/bin/listed"]}' > "$w/.ai-setup/config.json"; echo old > "$w/ai-setup/bin/edited"
git -C "$w" add -A; git -C "$w" commit -qm base; git -C "$w" push -q origin main main:dev
echo new > "$w/ai-setup/bin/edited"; echo x > "$w/ai-setup/bin/listed"; echo x > "$w/ai-setup/bin/fresh"; echo x > "$w/ai-setup/hooks/extra"
git -C "$w" add -A; git -C "$w" commit -qm tooling; git -C "$w" push -q origin main
: > "$tmp/gh.log"; out=$(cd "$w" && "$bin/ai-sync-tooling" dev 2>&1); rc=$?
line=$(grep 'not in riskPaths' <<<"$out")
ok "$([ $rc -eq 0 ] && [[ "$line" == *ai-setup/bin/fresh* && "$line" == *ai-setup/hooks/extra* ]] && echo 1)" "sync-tooling: names new unlisted scripts and hooks" "rc=$rc $out"
ok "$([ -n "$line" ] && [[ "$line" != *bin/listed* && "$line" != *bin/edited* ]] && echo 1)" "sync-tooling: not a listed one, nor an edited one" "$line"
ok "$(grep -q 'ai-setup/bin/fresh' "$tmp/gh.log" && echo 1)" "sync-tooling: the PR body says it too" "$(cat "$tmp/gh.log")"

exit $fail
