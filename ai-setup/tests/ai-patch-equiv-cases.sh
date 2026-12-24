#!/usr/bin/env bash
# ai-patch-equiv: exit 0 only when the new head is the reviewed SHA plus base changes; non-zero when it
# differs (1, naming the paths) or when it cannot tell. Builds a throwaway repo. $1 is the script under test.
set -uo pipefail
s=${1:-$(cd "$(dirname "$0")/.." && pwd)/bin/ai-patch-equiv}
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
repo=$tmp/repo
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
G() { git -C "$repo" "$@"; }
git init -q -b dev "$repo"; G config user.email t@t; G config user.name t; G config core.filemode true
put() { mkdir -p "$(dirname "$repo/$1")"; cat > "$repo/$1"; }
# png <file> <version>: a small binary whose content is unlike every other file's, so git sees no false renames.
png() { mkdir -p "$(dirname "$repo/$1")"; { printf '\x89PNG\r\n\x1a\n\0\0\0'; for i in 1 2 3 4 5 6 7 8; do printf '%s %s %s;' "$1" "$2" "$i"; done; } > "$repo/$1"; }
commit() { G add -A; G commit -qm "${1:-c}"; }
# edit <file> <sed script>: in-place edit that works with BSD and GNU sed.
edit() { sed "$2" "$repo/$1" > "$tmp/edit" && cat "$tmp/edit" > "$repo/$1"; }

seq 40 | sed 's/^/line /' | put app/src/a.ts
seq 20 | sed 's/^/other /' | put app/src/b.ts
printf 'alpha\n-- drop guard\nselect 1;\nomega\n' | put db/q.sql
seq 8 | sed 's/^/name /' | put app/old-name.txt
echo readme | put README.md
printf '#!/bin/sh\necho hi\n' | put tools/run.sh
echo other | put tools/untouched.sh
png app/logo.png one; png app/shared.png one
echo lock | put pnpm-lock.yaml; echo lock | put app/pnpm-lock.yaml
echo 'row base' | put .ai-setup/classes.tsv; echo '{}' | put drizzle/meta/_journal.json
commit base
G switch -q -c pr
edit app/src/a.ts 's/^line 5$/line 5 reviewed/'
G mv app/old-name.txt app/new-name.txt
png app/logo.png reviewed; png app/shot.png reviewed
echo 'row pr' >> "$repo/.ai-setup/classes.tsv"
commit reviewed
old=$(G rev-parse HEAD)

fail=0
# check <0|1|nz> <label> <dir in repo> <pattern the output must have> <script args>...
check() { local want=$1 label=$2 dir=$3 pat=$4 out rc ok=1; shift 4
  out=$(cd "$repo/$dir" && "$s" "$@" 2>&1); rc=$?
  case $want in
    nz) [ "$rc" -ne 0 ] || ok=0; [[ "$out" != *patch-equivalent:* ]] || ok=0 ;;
    *) [ "$rc" -eq "$want" ] || ok=0 ;;
  esac
  [ -z "$pat" ] || [[ "$out" =~ $pat ]] || ok=0
  if [ $ok = 1 ]; then printf 'ok    %-2s %s\n' "$want" "$label"
  else printf 'FAIL  %-2s %s (exit %s: %s)\n' "$want" "$label" "$rc" "$(head -3 <<<"$out" | tr '\n' ' ')"; fail=1; fi; }
# from <branch>: a new head that starts at the reviewed SHA.
from() { G switch -q -C "$1" "$old"; }
head_sha() { G rev-parse HEAD; }

check 0 "same head (unchanged PNG, unchanged rename)"        . '' "$old" "$old" dev
from amended; G commit -q --amend -m reworded
check 0 "new commit, same tree"                              . '' "$old" "$(head_sha)" dev

# What changed after the review, with the base unchanged.
from t-text; edit app/src/a.ts 's/^line 9$/line 9 sneaked/'; commit
check 1 "text changed"                                       . 'app/src/a\.ts' "$old" "$(head_sha)" dev
from t-sub; echo sneaked >> "$repo/README.md"; commit
check 1 "from a subfolder, change outside it"                app 'README\.md' "$old" "$(head_sha)" dev
from t-png; png app/shot.png changed; commit
check 1 "same text, changed PNG"                             . 'app/shot\.png' "$old" "$(head_sha)" dev
from t-pngadd; png app/extra.png new; commit
check 1 "PNG added only in the new head"                     . 'app/extra\.png' "$old" "$(head_sha)" dev
from t-pngdel; rm "$repo/app/shot.png"; commit
check 1 "reviewed PNG dropped in the new head"               . 'app/shot\.png' "$old" "$(head_sha)" dev
from t-mode; chmod +x "$repo/tools/run.sh"; commit
check 1 "mode-only change (chmod +x)"                        . 'tools/run\.sh' "$old" "$(head_sha)" dev
from t-rename; G mv app/src/b.ts app/src/c.ts; commit
check 1 "file renamed after the review names both paths"     . 'app/src/b\.ts.*app/src/c\.ts' "$old" "$(head_sha)" dev
from t-empty; : > "$repo/app/empty.ts"; commit
check 1 "empty file added"                                   . 'app/empty\.ts' "$old" "$(head_sha)" dev
from t-order; edit app/src/a.ts '/^line 5 reviewed$/d'; echo 'line 5 reviewed' >> "$repo/app/src/a.ts"; commit
check 1 "reviewed line moved within its file"                . 'app/src/a\.ts' "$old" "$(head_sha)" dev
from t-move; edit app/src/a.ts 's/^line 5 reviewed$/line 5/'; edit app/src/b.ts 's/^other 5$/line 5 reviewed/'; commit
check 1 "reviewed line moved to another file"                . 'app/src/b\.ts' "$old" "$(head_sha)" dev
from t-sql; edit db/q.sql '/^-- drop guard$/d'; commit
check 1 "removed line that starts with -- (SQL comment)"     . 'db/q\.sql' "$old" "$(head_sha)" dev

# Nothing is excluded: a change to any of the three paths the script once skipped needs a new look.
from t-rootlock; echo more >> "$repo/pnpm-lock.yaml"; commit
check 1 "root lockfile changed"                              . 'pnpm-lock\.yaml' "$old" "$(head_sha)" dev
from t-config; echo '{"riskPaths":[]}' > "$repo/.ai-setup/config.json"; commit
check 1 "root .ai-setup/ config added"                       app '\.ai-setup/config\.json' "$old" "$(head_sha)" dev
from t-journal; echo '{"a":1}' > "$repo/drizzle/meta/_journal.json"; commit
check 1 "root drizzle/meta changed"                          . 'drizzle/meta/_journal\.json' "$old" "$(head_sha)" dev
from t-nestedlock; echo more >> "$repo/app/pnpm-lock.yaml"; commit
check 1 "a nested lockfile, from its folder"                 app 'app/pnpm-lock\.yaml' "$old" "$(head_sha)" dev
export GIT_LITERAL_PATHSPECS=1
check 1 "GIT_LITERAL_PATHSPECS=1: a changed file"            . 'README\.md' "$old" "$(G rev-parse t-sub)" dev
unset GIT_LITERAL_PATHSPECS

# It cannot tell: never "equivalent".
from t-bad; echo sneaked >> "$repo/README.md"; commit; bad=$(head_sha)
check nz "missing base"                                      . 'no-such-base' "$old" "$bad" origin/no-such-base
check nz "default base origin/dev does not exist"            . 'origin/dev' "$old" "$bad"
check nz "unknown reviewed SHA"                              . 'deadbeef' deadbeef "$bad" dev
check nz "unknown new head"                                  . 'deadbeef' "$old" deadbeef dev
check nz "both SHAs unknown"                                 . 'deadbee' deadbee1 deadbee2 dev
G switch -q --orphan lonely; echo x | put x.txt; commit
check nz "no common history with the base"                   . 'ai-patch-equiv|fatal' "$old" "$(head_sha)" dev
check nz "new head already inside the base"                  . 'already in' "$old" "$(G rev-parse dev)" dev

# Any git command that fails: a shim fails the Nth git call, for every call the script makes on an
# equivalent head, so only the failure can stop it.
real=$(command -v git); mkdir -p "$tmp/shim"
cat > "$tmp/shim/git" <<EOF
#!/usr/bin/env bash
n=\$((\$(cat "$tmp/calls" 2>/dev/null || echo 0) + 1)); echo "\$n" > "$tmp/calls"
[ "\$n" != "\${FAIL_NTH:-}" ] || { echo "fatal: injected failure in git \$*" >&2; exit 128; }
exec "$real" "\$@"
EOF
chmod +x "$tmp/shim/git"
# inject <label> <reviewed> <head> <base>: an equivalent head, with each git call failed in turn.
inject() {
  local nth=1 out rc cmd
  while [ $nth -le 60 ]; do
    rm -f "$tmp/calls"
    out=$(cd "$repo" && PATH="$tmp/shim:$PATH" FAIL_NTH=$nth "$s" "$2" "$3" "$4" 2>&1); rc=$?
    [[ "$out" == *"injected failure"* ]] || break
    cmd=$(sed -n 's/.*injected failure in git \([a-z-]*\).*/\1/p' <<<"$out" | head -1)
    if [ $rc -ne 0 ] && [[ "$out" != *patch-equivalent:* ]]; then echo "ok    nz $1: git call $nth ($cmd) fails"
    else echo "FAIL  nz $1: git call $nth ($cmd) fails (exit $rc)"; fail=1; fi
    nth=$((nth + 1))
  done
  # The last run failed nothing: it must pass, and have made no call that was never failed.
  if [ $nth -gt 1 ] && [ $rc = 0 ] && [ "$(cat "$tmp/calls")" -eq $((nth - 1)) ]; then echo "ok    0  $1: all $((nth - 1)) git calls were failed once"
  else echo "FAIL  0  $1: the injection stopped at call $nth of $(cat "$tmp/calls") (exit $rc)"; fail=1; fi
}
from t-shim; G commit -q --amend -m shim
inject "same tree" "$old" "$(head_sha)" dev

# The base moves: only base changes on top of the reviewed SHA stay equivalent.
G switch -q dev
png app/shared.png two; png app/added-by-base.png two
edit app/src/a.ts 's/^line 30$/line 30 from base/'
chmod +x "$repo/tools/untouched.sh"; G mv tools/untouched.sh tools/moved.sh
commit "base moves"
from merged; G merge -q --no-edit dev; merged=$(head_sha)
check 0 "clean base merge (base adds and changes PNGs, mode, rename)" . '' "$old" "$merged" dev
check 0 "clean base merge, from a subfolder"                 app '' "$old" "$merged" dev
G switch -q -C rebased dev; G cherry-pick "$old" >/dev/null
check 0 "same patch rebased on the new base"                 . '' "$old" "$(head_sha)" dev
G switch -q -C merged-plus "$merged"; png app/shared.png sneaked; commit
check 1 "base merge plus a PNG edit the PR never had"        . 'app/shared\.png' "$old" "$(head_sha)" dev
G switch -q -C merged-dropped "$merged"; png app/shared.png one; commit
check 1 "base merge that drops a base PNG change"            . 'app/shared\.png' "$old" "$(head_sha)" dev

# Conflicts: a hand resolution is unreviewed.
G switch -q -C excl-conflict dev; echo 'row other' >> "$repo/.ai-setup/classes.tsv"; commit
base_excl=$(head_sha)
from resolved-excl; G merge -q --no-edit "$base_excl" >/dev/null 2>&1
printf 'row base\nrow pr\nrow other\n' > "$repo/.ai-setup/classes.tsv"; commit
check 1 "root .ai-setup/ conflict resolved by hand"          . 'conflict.\.ai-setup/classes\.tsv' "$old" "$(head_sha)" "$base_excl"
G switch -q -C png-conflict dev; png app/logo.png base-version; commit; base_png=$(head_sha)
from resolved-png; G merge -q --no-edit "$base_png" >/dev/null 2>&1
G checkout -q "$old" -- app/logo.png; commit
check 1 "PNG conflict resolved by keeping the reviewed one"  . 'app/logo\.png' "$old" "$(head_sha)" "$base_png"
G switch -q -C del-conflict dev; G rm -q app/logo.png; commit; base_del=$(head_sha)
from resolved-del; G merge -q --no-edit "$base_del" >/dev/null 2>&1
G add app/logo.png; G commit -qm resolved
check 1 "modify/delete conflict resolved by keeping the file" . 'app/logo\.png' "$old" "$(head_sha)" "$base_del"

# Conflicted paths are named from the root, whatever folder it runs from.
check 1 "PNG conflict, from its folder, names the full path" app 'conflict.app/logo\.png' "$old" "$(G rev-parse resolved-png)" "$base_png"
from nested-reviewed; echo more >> "$repo/app/pnpm-lock.yaml"; commit; nested=$(head_sha)
G switch -q -C lock-conflict dev; G rm -q app/pnpm-lock.yaml; commit; base_lock=$(head_sha)
G switch -q -C resolved-lock "$nested"; G merge -q --no-edit "$base_lock" >/dev/null 2>&1
G add app/pnpm-lock.yaml; G commit -qm resolved
check 1 "nested lockfile conflict, from its folder"          app 'app/pnpm-lock\.yaml' "$nested" "$(head_sha)" "$base_lock"

# A class registry at the root .ai-setup/, one row per class in order: rows added in different places
# merge by themselves, and any other edit of a row after the review needs a new look.
reg=.ai-setup/classes.tsv
rows() { printf '%s\n' '# class' "$@" > "$repo/$reg"; }
G switch -q -C r0 dev; rows a c e g i k; commit registry
# side <branch> <row>...: a branch from the registry commit with these rows; prints its SHA.
side() { local n=$1; shift; G switch -q -C "$n" r0; rows "$@"; commit "$n"; head_sha; }
# merged_into <branch> <reviewed> <base>: the reviewed branch after `git merge <base>`; prints the head.
merged_into() { G switch -q -C "$1" "$2"; G merge -q --no-edit "$3" >/dev/null 2>&1 || echo "FAIL  0  setup: no clean merge for $1" >&2; head_sha; }
# by_hand <branch> <reviewed> <base> <row>...: the same merge, whatever it says, then these rows.
by_hand() { local n=$1 r=$2 b=$3; shift 3; G switch -q -C "$n" "$r"; G merge -q --no-commit "$b" >/dev/null 2>&1; rows "$@"; commit "$n"; head_sha; }

pr=$(side r-pr a b c e g i k); base=$(side r-base a c e g i j k)
m=$(merged_into r-merged "$pr" "$base")
check 0 "registry: both add a row in place"                  . '' "$pr" "$m" "$base"
pr_edit=$(side r-pr-edit a c2 e g i k); h=$(merged_into r-edit-merged "$pr_edit" "$base")
check 0 "registry: the PR edits a row, the base adds one"    . '' "$pr_edit" "$h" "$base"

h=$(by_hand r-own "$pr" "$base" a b2 c e g i j k)
check 1 "registry: the PR's row changed"                     . 'classes\.tsv' "$pr" "$h" "$base"
h=$(by_hand r-drop "$pr" "$base" a c e g i j k)
check 1 "registry: the PR's row dropped"                     . 'classes\.tsv' "$pr" "$h" "$base"
h=$(by_hand r-basedrop "$pr" "$base" a b c e g i k)
check 1 "registry: the base's row dropped"                   . 'classes\.tsv' "$pr" "$h" "$base"
pr_del=$(side r-pr-del a c g i k); beside=$(side r-base-beside a c e f g i k)
h=$(by_hand r-undo-beside "$pr_del" "$beside" a c e f g i k)
check 1 "registry: the PR's deletion undone beside a base row" . 'classes\.tsv' "$pr_del" "$h" "$beside"
h=$(by_hand r-undo-far "$pr_del" "$base" a c e g i j k)
check 1 "registry: the PR's deletion undone elsewhere"       . 'classes\.tsv' "$pr_del" "$h" "$base"
base_del=$(side r-base-del a c e i k)
h=$(by_hand r-undo-base "$pr" "$base_del" a b c e g i k)
check 1 "registry: the base's deletion undone"               . 'classes\.tsv' "$pr" "$h" "$base_del"
gap=$(side r-base-gap a b9 c e g i k)
h=$(by_hand r-gap "$pr" "$gap" a b b9 c e g i k)
check 1 "registry: a same-gap conflict resolved by hand"     . 'conflict.\.ai-setup/classes\.tsv' "$pr" "$h" "$gap"

exit $fail
