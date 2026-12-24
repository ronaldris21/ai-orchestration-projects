#!/usr/bin/env bash
# ai-ci-record <sha> [project-dir]: exit 0 only for a green, clean record of exactly that commit, kept in the main
# checkout. Every other case exits 1 with a reason, because exit 0 lets QA and releases skip a CI run.
set -uo pipefail
s=${1:-$(cd "$(dirname "$0")/.." && pwd)/bin/ai-ci-record}
tmp=$(mktemp -d); tmp=$(cd "$tmp" && pwd -P); trap 'rm -rf "$tmp"' EXIT
unset AI_SETUP_PROJECT AI_SETUP_CI_RECORDS
repo=$tmp/repo wt=$tmp/wt proj=projects/demo
records=$repo/$proj/.ai-setup/runs/ci-sha
git init -q -b main "$repo"; git -C "$repo" config user.email t@t; git -C "$repo" config user.name t
mkdir -p "$repo/$proj/.ai-setup" "$repo/projects/two/.ai-setup" "$repo/tooling"
echo '{}' > "$repo/$proj/.ai-setup/config.json"; echo '{}' > "$repo/projects/two/.ai-setup/config.json"
touch "$repo/tooling/keep"
git -C "$repo" add -A; git -C "$repo" commit -qm base
git -C "$repo" worktree add -q --detach "$wt"
sha=$(git -C "$repo" rev-parse HEAD)
other=0123456789012345678901234567890123456789
mkdir -p "$records"

# record <jq filter>: the green record of $sha, changed by the filter.
record() { jq -n --arg s "$sha" '{sha:$s,endSha:$s,branch:"t/x",clean:true,ok:true,stages:[]}' | jq "$1" > "$records/$sha.json"; }
raw() { printf '%s' "$1" > "$records/$sha.json"; }

fail=0
pass() { printf 'ok    %s\n' "$1"; }
flunk() { printf 'FAIL  %s (%s)\n' "$1" "$2"; fail=1; }
# green <label> <cmd...>: exit 0 and stdout is the record path, nothing else.
green() { local label=$1 out rc; shift
  out=$("$@" 2>"$tmp/err"); rc=$?
  if [ $rc = 0 ] && [ "$out" = "$records/$sha.json" ]; then pass "$label"; else flunk "$label" "exit $rc: $out $(cat "$tmp/err")"; fi; }
# no <label> <reason regex> <cmd...>: exit 1, nothing on stdout, and the reason on stderr.
no() { local label=$1 why=$2 out rc; shift 2
  out=$("$@" 2>"$tmp/err"); rc=$?
  if [ $rc = 1 ] && [ -z "$out" ] && grep -qE -- "$why" "$tmp/err"; then pass "$label"; else flunk "$label" "exit $rc, want 1 and /$why/: $out $(cat "$tmp/err")"; fi; }

p=$repo/$proj
record .
green "ok and clean record of the commit"                 "$s" "$sha" "$p"
green "asked from a worktree, read from the main checkout" "$s" "$sha" "$wt/$proj"
green "no project argument: the project around the cwd"   env -C "$wt/$proj" "$s" "$sha"
green "no project argument: AI_SETUP_PROJECT"             env -C "$repo" AI_SETUP_PROJECT=$proj "$s" "$sha"

record '.ok = false';         no "red"                    'ok is false'    "$s" "$sha" "$p"
record '.clean = false';      no "dirty"                  'clean is false' "$s" "$sha" "$p"
record ".endSha = \"$other\""; no "endSha mismatch"       'endSha is'      "$s" "$sha" "$p"
record ".sha = \"$other\" | .endSha = \"$other\""; no "record of another commit under this name" 'sha is' "$s" "$sha" "$p"
for f in sha endSha ok clean; do record "del(.$f)"; no "missing field $f" "$f is null" "$s" "$sha" "$p"; done
record '.ok = "true"';        no "ok as a string"         'ok is true'     "$s" "$sha" "$p"
record '.clean = 1';          no "clean as a number"      'clean is 1'     "$s" "$sha" "$p"
raw '{"ok": true,';           no "broken JSON"            'broken JSON'    "$s" "$sha" "$p"
raw '';                       no "empty file"             'not one JSON object' "$s" "$sha" "$p"
raw '[]';                     no "not an object"          'not one JSON object' "$s" "$sha" "$p"
record .; green_doc=$(cat "$records/$sha.json")
raw "{\"ok\": false} $green_doc"; no "a second document after a red one" 'not one JSON object' "$s" "$sha" "$p"
raw "$green_doc {\"ok\": false}"; no "a red document after a green one" 'not one JSON object' "$s" "$sha" "$p"
raw "$green_doc trailing";    no "green record with trailing garbage" 'broken JSON' "$s" "$sha" "$p"
record .; chmod 000 "$records/$sha.json"
[ -r "$records/$sha.json" ] || no "unreadable file"       'cannot read'    "$s" "$sha" "$p"
chmod 644 "$records/$sha.json"
rm "$records/$sha.json";      no "no record"              'no CI record'   "$s" "$sha" "$p"

record .
no "short SHA"                      'full 40-character' "$s" "${sha:0:12}" "$p"
no "a ref instead of a SHA"         'full 40-character' "$s" HEAD "$p"
no "a path instead of a SHA"        'full 40-character' "$s" "../ci-sha/$sha" "$p"
no "no arguments"                   'usage'             "$s"
no "too many arguments"             'usage'             "$s" "$sha" "$p" extra
no "folder that does not exist"     'no ai-setup project' "$s" "$sha" "$repo/projects/nope"
mkdir -p "$tmp/plain";  no "folder outside any repository" 'no ai-setup project' "$s" "$sha" "$tmp/plain"
git init -q "$tmp/bare-repo"; no "repository with no project" 'no ai-setup project' "$s" "$sha" "$tmp/bare-repo"
no "two projects and none named"    'no ai-setup project' env -C "$repo/tooling" "$s" "$sha"
no "the other project has no record" 'no CI record'     "$s" "$sha" "$repo/projects/two"

# Nothing in the environment moves the records folder.
mkdir -p "$tmp/forged" "$wt/$proj/.ai-setup/runs/ci-sha"
cp "$records/$sha.json" "$tmp/forged/"; mv "$records/$sha.json" "$wt/$proj/.ai-setup/runs/ci-sha/"
no "a record in the worktree does not count" 'no CI record' "$s" "$sha" "$wt/$proj"
no "AI_SETUP_CI_RECORDS is ignored" 'no CI record' env AI_SETUP_CI_RECORDS="$tmp/forged" "$s" "$sha" "$p"
mkdir -p "$tmp/out/.ai-setup/runs/ci-sha"; echo '{}' > "$tmp/out/.ai-setup/config.json"; cp "$tmp/forged/$sha.json" "$tmp/out/.ai-setup/runs/ci-sha/"
no "AI_SETUP_PROJECT cannot leave the checkout" 'outside the main checkout' env -C "$repo" AI_SETUP_PROJECT=../out "$s" "$sha"
git init -q "$tmp/forge-repo"; mkdir -p "$tmp/forge-repo/$proj/.ai-setup/runs/ci-sha"
cp "$tmp/forged/$sha.json" "$tmp/forge-repo/$proj/.ai-setup/runs/ci-sha/"
no "GIT_COMMON_DIR is ignored"      'no CI record'      env GIT_COMMON_DIR="$tmp/forge-repo/.git" "$s" "$sha" "$p"
no "GIT_DIR is ignored"             'no CI record'      env GIT_DIR="$tmp/forge-repo/.git" "$s" "$sha" "$p"

[ $fail = 0 ] && echo "all cases passed" || echo "cases FAILED"
exit $fail
