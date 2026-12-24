#!/usr/bin/env -S bash -p
# run-all.sh (from the project folder): runs every ai-setup/tests/*-cases.sh in a closed environment with a time limit
# each, and records the result for HEAD in the main checkout. ai-review-gate requires that record, green, for a head
# that changes ai-setup/.
# Exit 0 green; 1 not green (a suite failed, was cut off or stopped, none found, dirty tree, HEAD moved);
# 2 could not start or write the record; 130 interrupted, nothing recorded.
set -uo pipefail
unset BASH_ENV ENV AI_SETUP_PROJECT GIT_DIR GIT_COMMON_DIR GIT_WORK_TREE
limit=600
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

d="" t=""
trap '[ -z "$d" ] || rm -rf "${d:?}"; [ -z "$t" ] || rm -f "${t:?}"' EXIT
trap 'for g in ${AI_DEADLINE_GROUPS:-}; do kill -KILL -- "-$g" 2>/dev/null; done; exit 130' INT TERM HUP
d=$(mktemp -d) && mkdir "$d/home" "$d/tmp" "$d/shims" || die "cannot make a private folder"
printf '[user]\n\tname = run-all\n\temail = run-all@localhost\n' > "$d/home/.gitconfig"
# A real tool a suite forgot to stub lands here: it is logged and fails the suite.
for tool in gh treehouse osascript curl claude; do
  printf '#!/bin/sh\necho "%s $*" >> "%s/calls"\nexit 97\n' "$tool" "$d" > "$d/shims/$tool"
done
chmod +x "$d"/shims/* || die "cannot write the fake tools"

results=() count=0 failed=0
for f in "$here"/*-cases.sh; do
  [ -f "$f" ] || continue
  name=${f##*/} start=$SECONDS
  : > "$d/calls"; cd "$d/tmp" || die "cannot enter $d/tmp"
  # Called directly, not in $( ), so that the trap sees AI_DEADLINE_GROUPS.
  ai_deadline "$limit" env -i HOME="$d/home" TMPDIR="$d/tmp" LANG=en_US.UTF-8 PATH="$d/shims:$PATH" bash "$f" > "$d/out"
  rc=$? secs=$((SECONDS - start)) mark=FAIL reason=""
  if [ "$rc" = 137 ] && [ "$secs" -ge "$limit" ]; then reason="killed after $limit s"
  elif [ "$rc" -gt 128 ] && sig=$(kill -l $((rc - 128)) 2>/dev/null); then mark=KILL reason="interrupted by SIG$sig (exit $rc), stopped from outside: run it again"
  elif [ "$rc" != 0 ]; then reason="exit $rc"
  elif LC_ALL=C grep -q '^FAIL' "$d/out"; then reason="printed FAIL"
  elif ! LC_ALL=C grep -q '^ok' "$d/out"; then reason="printed no ok line"
  fi
  [ ! -s "$d/calls" ] || reason="${reason:+$reason; }called a real tool: $(head -3 "$d/calls" | cut -c1-80 | tr '\n' ' ')"
  passed=$(LC_ALL=C grep -c '^ok' "$d/out")
  ok=true; [ -z "$reason" ] || ok=false
  if $ok; then echo "ok    $name (${secs} s, $passed cases)"
  else
    failed=$((failed + 1))
    echo "$mark  $name: $reason (${secs} s)"
    { LC_ALL=C grep '^FAIL' "$d/out"; cat "$d/calls"; echo '-- last lines'; tail -20 "$d/out"; } | sed 's/^/      /'
  fi
  results+=("$(jq -cn --arg name "$name" --arg reason "$reason" --argjson ok "$ok" --argjson seconds "$secs" --argjson passed "$passed" \
    '{name:$name,ok:$ok,seconds:$seconds,passed:$passed,reason:$reason}')") || die "jq failed"
  count=$((count + 1))
done

end_sha=$(head_sha) || end_sha=""
is_clean || clean=false
ok=true
[ "$count" -gt 0 ] || { ok=false; echo "FAIL  no *-cases.sh in $here"; }
[ "$failed" = 0 ] || ok=false
[ "$clean" = true ] || { ok=false; echo "FAIL  the tree is not clean: commit or remove what git status shows"; }
[ "$sha" = "$end_sha" ] || { ok=false; echo "FAIL  HEAD moved during the run (${sha:0:12} -> ${end_sha:0:12})"; }
mkdir -p "$(dirname "$rec")" && t=$(mktemp "$rec.XXXXXX") &&
  printf '%s\n' ${results[@]+"${results[@]}"} |
  jq -s --arg sha "$sha" --arg endSha "$end_sha" --argjson clean "$clean" --argjson ok "$ok" --arg startedAt "$started" \
    --arg finishedAt "$(date -u +%Y-%m-%dT%H:%M:%SZ)" '{sha:$sha,endSha:$endSha,clean:$clean,ok:$ok,startedAt:$startedAt,finishedAt:$finishedAt,suites:.}' > "$t" &&
  mv -f "$t" "$rec" || die "cannot write $rec"
echo "run-all: ok=$ok, $count suites, $failed not passed, ${SECONDS} s; $rec"
$ok
