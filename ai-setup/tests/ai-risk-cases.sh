#!/usr/bin/env bash
# ai-risk: the list comes from origin/dev, whatever cannot be read is high, and --diff fails only for a missing plan.
# Throwaway repo with an origin, a project in projects/p and its list committed on dev.
set -uo pipefail
bin="$(cd "$(dirname "$0")/../bin" && pwd)/ai-risk"
tmp=$(cd "$(mktemp -d)" && pwd -P); trap 'rm -rf "$tmp"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
unset GIT_DIR GIT_WORK_TREE GIT_COMMON_DIR
repo=$tmp/repo project=$tmp/repo/projects/p
cfg=$project/.ai-setup/config.json tickets=$project/.ai-setup/tickets
G() { git -C "$repo" "$@"; }
git init -q --bare "$tmp/origin.git"
git init -q -b dev "$repo"; G remote add origin "$tmp/origin.git"
mkdir -p "$tickets" "$project/db" "$project/src"
echo 'projects/p/.ai-setup/tickets/' > "$repo/.gitignore"
# commit_list <config.json>: on the current branch.
commit_list() { echo "$1" > "$cfg"; G add -A; G commit -qm list; }
echo 'select 1;' > "$project/db/a.sql"; echo ok > "$project/src/a.ts"
commit_list '{"riskPaths":["other/"]}'; G push -q origin dev dev:main        # main keeps this older list
commit_list '{"riskPaths":["db/",".github/","drizzle/"]}'; G push -q origin dev

ticket() { printf -- '---\nid: %s\n%s---\n\n## Log\n%s' "$1" "${2:-}" "${3:-}" > "$tickets/$1-x.md"; }
APPROVED='- 2026-12-06 10:00 · reviewer · PLAN APPROVED'$'\n'
ticket T-db    $'touches: db/\n'
ticket T-plain $'touches: src/a.ts\n'
ticket T-leaf  $'touches: [drizzle, docs/x.md]\n'
ticket T-gh    $'touches: .github/x.yml\n'
ticket T-note  $'touches: src/a.ts (new, see db/), docs/x.md\n'
ticket T-flag  $'touches: src/a.ts\nrisk: high\n'
ticket T-low   $'touches: db/a.sql\nrisk: normal\n'
ticket T-plan  $'touches: src/a.ts\n' "$APPROVED"
ticket T-undone $'touches: src/a.ts\n' "$APPROVED"$'- 2026-12-06 11:00 · reviewer · PLAN CHANGES (rev 2)\n'

fail=0
# is <label> <word> <exit> <stderr regex, empty for no stderr> <ticket> [ai-risk args]; runs in $at.
at=$repo
is() { local label=$1 word=$2 want=$3 re=$4 id=$5 out err rc ok=1; shift 5
  out=$(cd "$at" && "$bin" "$tickets/$id-x.md" "$@" 2>"$tmp/err"); rc=$?; err=$(cat "$tmp/err")
  [ "$out" = "$word" ] && [ "$rc" = "$want" ] || ok=0
  if [ -z "$re" ]; then [ -z "$err" ] || ok=0; else grep -Eq -- "$re" <<<"$err" || ok=0; fi
  if [ $ok = 1 ]; then echo "ok    $label"; else echo "FAIL  $label (got '$out' exit $rc: ${err//$'\n'/ })"; fail=1; fi; }
# change <branch> <file>...: a branch from dev that writes these repo-root paths.
change() { local b=$1 f; shift; G switch -q -c "$b" dev
  for f in "$@"; do mkdir -p "$(dirname "$repo/$f")"; echo "$b" > "$repo/$f"; done
  G add -A; G commit -qm "$b"; G switch -q dev; }
change risky projects/p/db/b.sql
change plain projects/p/src/b.ts
change rootfile .github/workflows/ci.yml
change accent 'projects/p/db/añadir.sql'
G switch -q -c moved dev; G mv projects/p/db/a.sql projects/p/src/a.sql; G commit -qm moved; G switch -q dev

is "touches: in the list: high, with the reason"       high   0 '^high: db/ matches db/$' T-db
is "ordinary ticket: normal, nothing on stderr"        normal 0 '' T-plain
is "ordinary ticket and diff: normal"                  normal 0 '' T-plain --diff dev...plain
is "a (note) in touches: is not a path"                normal 0 '' T-note
is "drizzle is drizzle/"                               high   0 'drizzle matches drizzle/' T-leaf
is "repo-root path in touches:"                        high   0 'matches \.github/' T-gh
is "repo-root path in the diff"                        high   1 '^high: \.github/workflows/ci\.yml matches \.github/$' T-plain --diff dev...rootfile
is "risky diff, no plan: exit 1, names the file"       high   1 '^high: db/b\.sql matches db/$' T-plain --diff dev...risky
is "the exit 1 says the plan is missing"               high   1 'no PLAN APPROVED' T-plain --diff dev...risky
is "risky diff, plan approved, no flag: exit 0"        high   0 'db/b\.sql' T-plan --diff dev...risky
is "a later PLAN CHANGES withdraws the approval"       high   1 'db/b\.sql' T-undone --diff dev...risky
is "risk: high on a harmless diff, no plan: exit 1"    high   1 'ticket says risk: high' T-flag --diff dev...plain
is "risk: high without --diff: exit 0"                 high   0 'ticket says risk: high' T-flag
is "risk: normal cannot lower a risky diff"            high   1 'db/' T-low --diff dev...risky
is "a file renamed out of a risky folder keeps its old name" high 1 'db/a\.sql matches db/' T-plain --diff dev...moved
is "a non-ASCII file name still matches"               high   1 'matches db/' T-plain --diff dev...accent
G config diff.relative true; at=$project/src
is "diff.relative cannot hide files outside the folder" high  1 'db/b\.sql' T-plain --diff dev...risky
G config --unset diff.relative; at=$repo

# No room for bash's temp files (a file size limit of one block) and a list of files that is longer than that.
names=(); for i in $(seq 1 61); do names+=("projects/p/db/a-long-file-name-$i.sql"); done
change long "${names[@]}"; change longplain "${names[@]/db/src}"
ticket T-long "touches: $(printf 'src/a-long-file-name-%s.ts, ' $(seq 1 61))db/a.sql"$'\n'
small() { (trap '' XFSZ; ulimit -S -f 1; "$@"; exit $fail) | cat || fail=1; }   # cat: the limit holds for a log file too
is "a long list of changed files"                      high   1 '^high: db/.* matches db/$' T-plain --diff dev...long
small is "the same when it can't be written to a file" high   1 '^high: db/.* matches db/$' T-plain --diff dev...long
small is "a harmless one is normal there too"          normal 0 '' T-plain --diff dev...longplain
small is "a long touches: that can't be written to a file" high 0 '^high: db/a\.sql matches db/$' T-long

# The list is origin/dev's, not the checkout's, the branch's or the PR base's.
echo '{"riskPaths":["other/"]}' > "$cfg"
is "the checkout's list is not read (touches:)"        high   0 'db/' T-db
is "the checkout's list is not read (diff)"            high   1 'db/' T-plain --diff dev...risky
G checkout -q -- "$cfg"
G switch -q -c sly dev; echo sly > "$project/db/c.sql"; commit_list '{"riskPaths":["nothing/"]}'
is "a branch cannot drop an entry from its own grade"  high   1 'db/c\.sql matches db/' T-plain --diff origin/dev...HEAD
G switch -q dev
is "a PR into main is graded with dev's list"          high   1 'db/' T-plain --diff origin/main...risky
G branch origin/dev sly
is "a local branch called origin/dev does not stand in" high  0 'db/' T-db
G branch -qD origin/dev
git init -q "$tmp/other"; GIT_DIR="$tmp/other/.git" is "GIT_DIR does not move the list" high 0 'db/' T-db
G remote set-url origin "$tmp/missing.git"
is "offline: graded with origin/dev as last fetched (high)"   high   0 'db/' T-db
is "offline: graded with origin/dev as last fetched (normal)" normal 0 '' T-plain
G remote set-url origin "$tmp/origin.git"

# Whatever cannot be read is high, with the reason.
unread='^high: cannot read riskPaths from origin/dev: .+'
is "a git range that does not exist"                   high   1 '^high: cannot read the diff nope\.\.\.HEAD' T-plain --diff nope...HEAD
# dev_list <config.json, or - for no file>: what refs/remotes/origin/dev holds.
dev_list() { G switch -q -c listed dev
  if [ "$1" = - ]; then G rm -q "$cfg"; G commit -qm list; else echo "$1" > "$cfg"; G commit -qam list --allow-empty; fi
  G update-ref refs/remotes/origin/dev HEAD; G switch -q dev; G branch -qD listed; }
for bad in '-' '' '{' '{}' '[]' '{"riskPaths":[]}' '{"riskPaths":"db/"}' '{"riskPaths":["db/",""]}' '{"riskPaths":["db/",5]}'; do
  dev_list "$bad"; is "dev's config '$bad' is high" high 0 "$unread" T-plain
done
is "an unreadable list, with --diff and no plan: exit 1" high 1 "$unread" T-plain --diff dev...plain
is "an unreadable list, with a plan: exit 0"             high 0 "$unread" T-plan --diff dev...plain
G update-ref -d refs/remotes/origin/dev
is "no origin/dev at all is high"                      high   0 "$unread" T-plain

# A bare ID is looked up in AI_SETUP_TICKETS. Every call that names no single readable ticket exits 2 with one line and no grade.
G update-ref refs/remotes/origin/dev dev
# call <label> <word> <exit> <stderr regex, empty for no stderr> [ai-risk args]: the arguments as given, run in the repo.
call() { local label=$1 word=$2 want=$3 re=$4 out err rc ok=1; shift 4
  out=$(cd "$repo" && "$bin" "$@" 2>"$tmp/err"); rc=$?; err=$(cat "$tmp/err")
  [ "$out" = "$word" ] && [ "$rc" = "$want" ] || ok=0
  if [ -z "$re" ]; then [ -z "$err" ] || ok=0; else grep -Eq -- "$re" <<<"$err" || ok=0; fi
  [ "$want" != 2 ] || [ "$(grep -c '' "$tmp/err")" = 1 ] || ok=0
  if [ $ok = 1 ]; then echo "ok    $label"; else echo "FAIL  $label (got '$out' exit $rc: ${err//$'\n'/ })"; fail=1; fi; }
ticket T-7 $'touches: db/\n'
ticket T-8 $'touches: src/a.ts\n'
ticket T-9 $'touches: src/a.ts\n'; cp "$tickets/T-9-x.md" "$tickets/T-9-y.md"
ticket T-12 $'touches: src/a.ts\n'
cp "$tickets/T-7-x.md" "$tickets/T-10.md"
export AI_SETUP_TICKETS=$tickets
call "an ID: high"                                high   0 '^high: db/ matches db/$' T-7
call "an ID: normal"                              normal 0 '' T-8
call "an ID of a file named <ID>.md"              high   0 'matches db/' T-10
call "an ID with --diff and no plan: exit 1"      high   1 'no PLAN APPROVED line in .*T-8-x\.md' T-8 --diff dev...risky
cp "$tickets/T-8-x.md" "$repo/T-7"
call "a file called like the ID does not stand in" high  0 'matches db/' T-7
rm "$repo/T-7"
call "an unknown ID"                              ''     2 '^ai-risk: no ticket T-99 in ' T-99
call "an ID is not a prefix of another"           ''     2 '^ai-risk: no ticket T-1 in ' T-1
call "an ambiguous ID names both files"           ''     2 'T-9 .*T-9-x\.md.*T-9-y\.md' T-9
call "a missing ticket file"                      ''     2 '^ai-risk: no ticket file ' "$tickets/T-none-x.md"
# Two files for one ID, in any mix of cases, with or without a slug: neither call may pick one.
ticket T-13 $'touches: db/\n'; cp "$tickets/T-12-x.md" "$tickets/T-13.md"       # the bare one is the harmless one
ticket T-14 $'touches: db/\n'; cp "$tickets/T-12-x.md" "$tickets/t-14-y.md"     # two slugs, two cases
ticket T-15 $'touches: db/\n'; mv "$tickets/T-15-x.md" "$tickets/t-15-y.md"; cp "$tickets/T-12-x.md" "$tickets/T-15.md"
for id in T-13 t-13; do call "ambiguous: a slug and a bare file, asked as $id" '' 2 'ambiguous: .*T-13-x\.md and .*T-13\.md' "$id"; done
for id in T-14 t-14; do call "ambiguous: two slugs in two cases, asked as $id" '' 2 'ambiguous: .*[Tt]-14-[xy]\.md and .*[Tt]-14-[xy]\.md' "$id"; done
for id in T-15 t-15; do call "ambiguous: a lower-case slug and a bare file, asked as $id" '' 2 'ambiguous: .*t-15-y\.md and .*T-15\.md' "$id"; done
call "an ID in the other case finds its one file"  high   0 'matches db/' t-7
unset AI_SETUP_TICKETS
call "an ID without AI_SETUP_TICKETS"             ''     2 'AI_SETUP_TICKETS' T-7
usage='^usage: ai-risk <ticket file or ID> \[--diff <git-range>\]$'
call "no argument"                                ''     2 "$usage"
call "--diff without a range"                     ''     2 "$usage" "$tickets/T-8-x.md" --diff
call "--diff with an empty range"                 ''     2 "$usage" "$tickets/T-8-x.md" --diff ''
call "a misspelt --diff does not grade"           ''     2 "$usage" "$tickets/T-8-x.md" --dif dev...risky
call "a range without --diff does not grade"      ''     2 "$usage" "$tickets/T-8-x.md" dev...risky
call "an argument after the range does not grade" ''     2 "$usage" "$tickets/T-8-x.md" --diff dev...plain dev...risky
if [ "$(id -u)" != 0 ]; then
  chmod 000 "$tickets/T-8-x.md"
  call "a ticket file that cannot be read"        ''     2 '^ai-risk: no ticket file ' "$tickets/T-8-x.md"
  chmod 644 "$tickets/T-8-x.md"
fi
exit $fail
