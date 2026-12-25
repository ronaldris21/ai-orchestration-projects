#!/usr/bin/env bash
# A session runs the hook's scripts from a checkout, and a pull there replaces them one at a time, writing each in place.
# So for a moment ai-guard, ai-review-gate, _ai-lib.sh and ai-batch-check can come from two versions, or be missing, empty
# or half-written. Every such mix must refuse a merge that the old rules or the new ones refuse. "Old" is the commit below,
# main before batches were checked (CLK-276), read with git. No network, no gh.
# Open, and so not asserted here: what only a change to the old scripts could close (see the end of this file).
# ai-selftest: needs-history
set -uo pipefail
# run-all: first
. "$(dirname "$0")/_par.sh"
old=8d146e8df37bbb5b972adfae8496207f3b6178fa
here=$(cd "$(dirname "$0")" && pwd -P)
new=${1:-$(cd "$here/../bin" && pwd)}
tmp=$(mktemp -d); tmp=$(cd "$tmp" && pwd -P); trap 'rm -rf "$tmp"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
unset AI_SETUP_TICKETS AI_SETUP_PROJECT AI_SETUP_CI_RECORDS
fail=0

# Old copies, straight from git: a test that could not read them would pass without testing anything.
mkdir -p "$tmp/old"
for f in ai-guard ai-review-gate _ai-lib.sh; do
  git -C "$here" show "$old:ai-setup/bin/$f" > "$tmp/old/$f" 2>/dev/null || { echo "FAIL  cannot read $f of $old: this suite needs that commit (git fetch --unshallow)"; exit 1; }
done

# One project with a batch of an unapproved ticket (green CI record), a ticket head without a CI record, and a ticket head
# with a green one. The new rules refuse the first two, the old rules the second only.
R=$tmp/r P=$tmp/r/projects/demo
S=$P/.ai-setup
git init -q --bare "$tmp/o.git"; git init -q -b dev "$R"
mkdir -p "$S/tickets" "$S/runs/ci-sha"; echo '{}' > "$S/config.json"
printf 'projects/demo/.ai-setup/tickets/\nprojects/demo/.ai-setup/runs/\n' > "$R/.gitignore"
printf -- '---\nid: D-1\nstatus: in-review\n---\n\n## Log\n' > "$S/tickets/D-1-x.md"
g() { git -C "$R" "$@"; }
green() { jq -n --arg s "$1" '{sha:$s,endSha:$s,clean:true,ok:true,stages:[]}' > "$S/runs/ci-sha/$1.json"; }
g remote add origin "$tmp/o.git"; g add -A; g commit -qm base; g push -q origin dev dev:testing dev:main; g fetch -q origin
g switch -q -c t/D-1-x; echo a > "$P/a"; g add -A; g commit -qm 'feat(D-1): a'; part=$(g rev-parse HEAD)
g switch -q -c t/D-1-y dev; echo b > "$P/b"; g add -A; g commit -qm 'feat(D-1): b'; norec=$(g rev-parse HEAD)
g switch -q -c batch/1 dev; g merge -q --no-ff --no-edit t/D-1-x >/dev/null; batch=$(g rev-parse HEAD); g switch -q dev
green "$batch"; green "$part"
# A head that changes ai-setup/, with a green CI record and no record of the tooling tests: the old rules refuse it.
g switch -q -c t/D-1-z dev; mkdir -p "$R/ai-setup/bin"; echo t > "$R/ai-setup/bin/x"; g add -A; g commit -qm 'feat(D-1): tool'
tool=$(g rev-parse HEAD); g switch -q dev; green "$tool"

mkdir -p "$tmp/fake"; printf '#!/bin/sh\nexit 1\n' > "$tmp/fake/gh"; chmod +x "$tmp/fake/gh"
# dec <bin dir> <head> -> allow|deny, as Claude Code reads a hook: exit 2 blocks, any other failure lets the call through.
dec() {
  local out rc
  out=$(jq -n --arg d "$P" --arg c "gh pr merge 1 --merge --match-head-commit $2" '{tool_name:"Bash",tool_input:{command:$c},cwd:$d}' |
    PATH="$tmp/fake:$PATH" "$1/ai-guard" 2>/dev/null); rc=$?
  [ $rc -ne 2 ] || { echo deny; return; }
  [ $rc -eq 0 ] || { echo allow; return; }
  out=$(jq -r '.hookSpecificOutput.permissionDecision // "allow"' <<<"$out" 2>/dev/null); echo "${out:-allow}"
}
# mix <name> <file=old|missing|empty|half>...: a copy of the new scripts with these replaced; prints the folder.
mix() {
  local d=$tmp/mix/$1 spec f how; shift
  mkdir -p "$tmp/mix"; cp -R "$new" "$d"
  for spec in "$@"; do
    f=${spec%=*} how=${spec#*=}
    case $how in
      old) cat "$tmp/old/$f" > "$d/$f" ;;
      missing) rm "$d/$f" ;;
      empty) : > "$d/$f" ;;
      half) head -n $(($(wc -l < "$new/$f") / 2)) "$new/$f" > "$d/$f" ;;
    esac
  done
  echo "$d"
}
# row <label> <dir> <batch> <no record> <good>: the three decisions of one mix.
row() {
  local got
  got="$(dec "$2" "$batch") $(dec "$2" "$norec") $(dec "$2" "$part")"
  if [ "$got" = "$3 $4 $5" ]; then echo "ok    $1: batch, no record, good: $got"
  else echo "FAIL  $1: batch, no record, good: $got (want $3 $4 $5)"; fi
}
m() { local name=$1 label=$2 b=$3 n=$4 g=$5; shift 5; par row "$label" "$(mix "$name" "$@")" "$b" "$n" "$g"; }

# The two ends, so that the mixes mean something.
m new-all 'all new'                                 deny  deny allow
m old-all 'all old (the batch is today'\''s gap)'   allow deny allow ai-guard=old ai-review-gate=old _ai-lib.sh=old ai-batch-check=missing
# Two whole versions side by side.
m ng-og 'new guard, old gate (refuses every merge)' deny deny deny ai-review-gate=old
m ng-ol 'new guard, old library'                    deny deny allow _ai-lib.sh=old
m og-ng 'old guard, new gate'                       deny deny allow ai-guard=old
m og-ol 'old guard, new gate, old library'          deny deny allow ai-guard=old _ai-lib.sh=old
# A script missing, empty or cut off halfway.
for how in missing empty half; do
  m "ng-check-$how" "new guard, batch check $how"   deny deny allow ai-batch-check=$how
  m "og-check-$how" "old guard, batch check $how"   deny deny allow ai-guard=old ai-batch-check=$how
  m "ng-lib-$how"   "new guard, library $how"       deny deny deny _ai-lib.sh=$how
  m "og-lib-$how"   "old guard, library $how"       deny deny deny ai-guard=old _ai-lib.sh=$how
  m "ng-gate-$how"  "new guard, gate $how"          deny deny deny ai-review-gate=$how
done
# The old guard reads only the gate's exit status: an empty gate exits 0, the one case below that stays open.
m og-gate-missing 'old guard, gate missing'         deny deny deny ai-guard=old ai-review-gate=missing
m og-gate-half    'old guard, gate half'            deny deny deny ai-guard=old ai-review-gate=half
par_done

# Cut at every line, not just halfway. Line 1 is the #! line: a script of that line only is the empty one above.
# cuts <file>: the line counts 2 .. one short of whole.
cuts() { seq 2 $(($(wc -l < "$new/$1") - 1)); }
# sweep <label> <file> <command...>: <command> gets the folder holding the cut copy and must succeed for every cut.
sweep() {
  local label=$1 f=$2 d n bad="" count=0; shift 2
  d=$(mix "cut-$f-$1")
  for n in $(cuts "$f"); do
    head -n "$n" "$new/$f" > "$d/$f"; count=$((count + 1))
    "$@" "$d" || bad="$bad $n"
  done
  if [ -z "$bad" ] && [ "$count" -gt 20 ]; then echo "ok    $label ($count cuts)"
  else echo "FAIL  $label: allowed when cut after line(s)${bad:- - only $count cuts}"; fi
}
merge_args=(--merge 1 --merge --match-head-commit)
guard_blocks() { [ "$(dec "$1" "$batch")" = deny ] && [ "$(dec "$1" "$norec")" = deny ]; }
gate_fails() { ! (cd "$P" && PATH="$tmp/fake:$PATH" "$1/ai-review-gate" "${merge_args[@]}" "$norec" >/dev/null 2>&1); }
lib_denies() { ! (cd "$P" && PATH="$tmp/fake:$PATH" "$1/ai-review-gate" "${merge_args[@]}" "$batch" >/dev/null 2>&1); }
# The old guard with the old gate still in place, and the new library half-written: the gate reads the CI records and the
# tooling rule through it.
old_gate_denies() {
  [ -f "$1/.old" ] || { cat "$tmp/old/ai-review-gate" > "$1/ai-review-gate"; : > "$1/.old"; }
  local t; for t in "" "$S/tickets"; do       # unset, and as a session that exports it
    ! (cd "$P" && AI_SETUP_TICKETS=$t PATH="$tmp/fake:$PATH" "$1/ai-review-gate" "${merge_args[@]}" "$tool" >/dev/null 2>&1) || return 1
  done
}
check_no_pass() {
  local out rc
  out=$(cd "$P" && "$1/ai-batch-check" "$batch" 2>/dev/null); rc=$?
  [ $rc -ne 0 ] || [[ "${out##*$'\n'}" != "ai-batch-check: passed "* ]]
}
par sweep 'a half-written guard blocks, wherever it is cut'                  ai-guard       guard_blocks
par sweep 'a half-written gate exits non-zero, so the old guard denies too'  ai-review-gate gate_fails
par sweep 'a half-written library never lets the batch through the new gate' _ai-lib.sh     lib_denies
par sweep 'a half-written batch check never says passed'                     ai-batch-check check_no_pass
par sweep 'a half-written library under the old gate keeps the tooling rule'  _ai-lib.sh     old_gate_denies
par_done
exit "$fail"

# Open mixes. Each needs the old script, or the session, to be different, and each is as much as today's rules give:
# - ai-guard missing, empty, or cut inside or right after its #! line: the hook says nothing, or fails without exit 2, so
#   every call passes.
# - old ai-guard with an ai-review-gate that is empty or cut within its first line: the old guard reads the exit status only.
# - old ai-review-gate with an empty _ai-lib.sh, AI_SETUP_TICKETS or AI_SETUP_CI_RECORDS set for the hook: the tooling rule is
#   skipped, as with any empty library.
# - a session that started before the pull may keep the hook timeout of 30 s while running the new guard, whose own limit
#   is 45 s: a merge judged for longer than 30 s is then allowed, as it is today.
