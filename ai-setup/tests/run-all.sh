#!/usr/bin/env -S bash -p
# run-all.sh (from the project folder): runs every ai-setup/tests/*-cases.sh in a closed environment with a time limit
# each, and records the result for HEAD in the main checkout. ai-review-gate requires that record, green, for a head
# that changes ai-setup/.
# Suites run side by side, at most $jobs at once, each with its own HOME, TMPDIR, working folder and fake tools. A line
# `# run-all: first` in a suite starts it before the others (for the long ones); `# run-all: alone` runs it after them
# with nothing beside it (for cases that depend on the machine's load or clock).
# Exit 0 green; 1 not green (a suite failed, was cut off, stopped or is missing, none found, dirty tree, HEAD moved);
# 2 could not start or write the record; 130 interrupted, nothing recorded.
set -uo pipefail
unset BASH_ENV ENV AI_SETUP_PROJECT GIT_DIR GIT_COMMON_DIR GIT_WORK_TREE
limit=600
jobs=4
die() { echo "run-all: $*" >&2; exit 2; }
here=$(cd "$(dirname "$0")" && pwd -P) || die "cannot find my own folder"
. "$here/../bin/_ai-lib.sh" || die "cannot read $here/../bin/_ai-lib.sh"
root=$(git -C "$here" rev-parse --show-toplevel) || die "$here is not in a git checkout"
[ "$(git rev-parse --show-toplevel 2>/dev/null)" = "$root" ] || die "run it from the project folder of the checkout that holds $here"
head_sha() { git -C "$root" rev-parse -q --verify 'HEAD^{commit}'; }
# Clean as `pnpm pipeline ci` judges it; from the root, so that a suite hidden by .git/info/exclude counts.
is_clean() { local s u; s=$(git -C "$root" status --porcelain) && u=$(git -C "$root" ls-files --others --exclude-per-directory=.gitignore) && [ -z "$s$u" ]; }
sha=$(head_sha) || die "cannot read HEAD"
clean=true; is_clean || clean=false
rec=$(ai_tooling_record "$sha") || die "cannot find the project: run it from the project folder"
started=$(date -u +%Y-%m-%dT%H:%M:%SZ)

# The suites of this run: those on disk and those of the commit, so that one that is not on disk is missed.
committed=$(git -C "$root" ls-tree --name-only "$sha" -- "${here#"$root"/}/") || die "cannot list the suites of $sha"
listed=$( { for f in "$here"/*-cases.sh; do [ -f "$f" ] && echo "${f##*/}"; done; printf '%s\n' "$committed" | sed 's|.*/||' | grep -- '-cases\.sh$'; } | LC_ALL=C sort -u)

d="" t="" live="" pids=() names=() results=() count=0 failed=0
# Stops what still runs: each suite's own shell kills its suite's process groups. By job, not by $live, so that one
# started just before the signal is stopped too.
cleanup() {
  trap '' INT TERM HUP
  local p; for p in $(jobs -p); do kill -TERM "$p" 2>/dev/null; done
  wait 2>/dev/null
  [ -z "$d" ] || rm -rf "${d:?}"; [ -z "$t" ] || rm -f "${t:?}"
}
trap cleanup EXIT
trap 'exit 130' INT TERM HUP
d=$(mktemp -d) || die "cannot make a private folder"

# one <index>: in a shell and process group of its own; leaves "<exit code> <seconds>" in the suite's rc file.
one() {
  trap - EXIT
  trap 'for g in ${AI_DEADLINE_GROUPS:-} $(jobs -p); do kill -KILL -- "-$g" 2>/dev/null; done; exit 130' INT TERM HUP
  local j=$d/$1 start=$SECONDS
  cd "$j/tmp" || exit 1
  # Called directly, not in $( ), so that the trap sees AI_DEADLINE_GROUPS.
  ai_deadline "$limit" env -i HOME="$j/home" TMPDIR="$j/tmp" LANG=en_US.UTF-8 PATH="$j/shims:$PATH" bash "$here/${names[$1]}" > "$j/out"
  echo "$? $((SECONDS - start))" > "$j/rc.new" && mv "$j/rc.new" "$j/rc"
}
# start <index>: makes the suite's folders and starts it.
start() {
  local j=$d/$1 tool
  [ -f "$here/${names[$1]}" ] || { report "$1"; return; }
  mkdir -p "$j/home" "$j/tmp" "$j/shims" && : > "$j/calls" || die "cannot make a private folder"
  printf '[user]\n\tname = run-all\n\temail = run-all@localhost\n' > "$j/home/.gitconfig"
  # A real tool a suite forgot to stub lands here: it is logged and fails the suite.
  for tool in gh treehouse osascript curl claude; do
    printf '#!/bin/sh\necho "%s $*" >> "%s/calls"\nexit 97\n' "$tool" "$j" > "$j/shims/$tool"
  done
  chmod +x "$j"/shims/* || die "cannot write the fake tools"
  set -m
  one "$1" &
  pids[$1]=$!
  set +m
  live="$live $1"
}
# report <index>: judges a suite that is over and prints its line, with what failed under it.
report() {
  local i=$1 j=$d/$1 name=${names[$1]} rc="" secs=0 mark=FAIL reason="" passed=0 ok=true sig
  [ ! -f "$j/rc" ] || read -r rc secs < "$j/rc"
  [ ! -f "$j/out" ] || passed=$(LC_ALL=C grep -c '^ok' "$j/out")
  if [ ! -d "$j" ]; then reason="missing: the commit has it, or had it when the run began, and it is not on disk"
  elif [ -z "$rc" ]; then mark=KILL reason="no result: its runner was stopped from outside: run it again"
  elif [ "$rc" = 137 ] && [ "$secs" -ge "$limit" ]; then reason="killed after $limit s"
  elif [ "$rc" -gt 128 ] && sig=$(kill -l $((rc - 128)) 2>/dev/null); then mark=KILL reason="interrupted by SIG$sig (exit $rc), stopped from outside: run it again"
  elif [ "$rc" != 0 ]; then reason="exit $rc"
  elif LC_ALL=C grep -q '^FAIL' "$j/out"; then reason="printed FAIL"
  elif [ "$passed" = 0 ]; then reason="printed no ok line"
  fi
  # _par.sh removes a job's file once it is read, so a folder left here holds a case nobody saw.
  [ -n "$reason" ] || ! ls -d "$j/tmp"/par.* >/dev/null 2>&1 || reason="left a job unread (a par without its par_done)"
  [ ! -s "$j/calls" ] || reason="${reason:+$reason; }called a real tool: $(head -3 "$j/calls" | cut -c1-80 | tr '\n' ' ')"
  [ -z "$reason" ] || ok=false
  if $ok; then echo "ok    $name (${secs} s, $passed cases)"
  else
    failed=$((failed + 1))
    echo "$mark  $name: $reason (${secs} s)"
    [ ! -f "$j/out" ] || { LC_ALL=C grep '^FAIL' "$j/out"; cat "$j/calls"; echo '-- last lines'; tail -20 "$j/out"; } | sed 's/^/      /'
  fi
  results[$i]=$(jq -cn --arg name "$name" --arg reason "$reason" --argjson ok "$ok" --argjson seconds "$secs" --argjson passed "$passed" \
    '{name:$name,ok:$ok,seconds:$seconds,passed:$passed,reason:$reason}') || die "jq failed"
}
# wait_below <n>: reports suites as they end, until fewer than n run.
wait_below() {
  local i still n
  while :; do
    still="" n=0
    for i in $live; do
      if kill -0 "${pids[i]}" 2>/dev/null; then still="$still $i" n=$((n + 1))
      else wait "${pids[i]}" 2>/dev/null; report "$i"; fi
    done
    live=$still
    [ "$n" -ge "$1" ] || return 0
    sleep 0.2
  done
}

marked() { grep -qx "# run-all: $1" "$here/${names[$2]}" 2>/dev/null; }
first="" rest="" alone=""
while IFS= read -r name; do
  [ -n "$name" ] || continue
  names[$count]=$name
  if marked alone "$count"; then alone="$alone $count"
  elif marked first "$count"; then first="$first $count"
  else rest="$rest $count"; fi
  count=$((count + 1))
done <<<"$listed"
for i in $first $rest; do wait_below "$jobs"; start "$i"; done
wait_below 1
for i in $alone; do start "$i"; wait_below 1; done

end_sha=$(head_sha) || end_sha=""
is_clean || clean=false
ok=true
[ "$count" -gt 0 ] || { ok=false; echo "FAIL  no *-cases.sh in $here"; }
[ "$failed" = 0 ] || ok=false
[ "${#results[@]}" = "$count" ] || { ok=false; echo "FAIL  ${#results[@]} results for $count suites"; }
[ "$clean" = true ] || { ok=false; echo "FAIL  the tree is not clean: commit or remove what git status shows"; }
[ "$sha" = "$end_sha" ] || { ok=false; echo "FAIL  HEAD moved during the run (${sha:0:12} -> ${end_sha:0:12})"; }
mkdir -p "$(dirname "$rec")" && t=$(mktemp "$rec.XXXXXX") &&
  printf '%s\n' ${results[@]+"${results[@]}"} |
  jq -s --arg sha "$sha" --arg endSha "$end_sha" --argjson clean "$clean" --argjson ok "$ok" --arg startedAt "$started" \
    --arg finishedAt "$(date -u +%Y-%m-%dT%H:%M:%SZ)" '{sha:$sha,endSha:$endSha,clean:$clean,ok:$ok,startedAt:$startedAt,finishedAt:$finishedAt,suites:.}' > "$t" &&
  mv -f "$t" "$rec" || die "cannot write $rec"
echo "run-all: ok=$ok, $count suites, $failed not passed, ${SECONDS} s; $rec"
$ok
