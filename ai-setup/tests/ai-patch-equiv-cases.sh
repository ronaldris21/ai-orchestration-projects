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
    cmd=$(grep -o 'injected failure in git .*' <<<"$out" | grep -oE ' (rev-parse|merge-base|init|merge-tree|diff-tree|ls-tree|cat-file)( |$)' | head -1)
    if [ $rc -ne 0 ] && [[ "$out" != *patch-equivalent:* ]]; then echo "ok    nz $1: git call $nth (${cmd// /}) fails"
    else echo "FAIL  nz $1: git call $nth (${cmd// /}) fails (exit $rc)"; fail=1; fi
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

# projects/*/.ai-setup/classes.tsv merges by union (the repository's own .gitattributes). The default checkout
# below (dev) has no .gitattributes, like a main checkout that is behind.
attrs=$(cd "$(dirname "$0")/../.." && pwd)/.gitattributes
reg=projects/p/.ai-setup/classes.tsv
G switch -q -C u0 dev; mkdir -p "$repo/$(dirname $reg)"; rows() { printf '%s\n' "$@" > "$repo/$reg"; }
rows h a b c; cp "$attrs" "$repo/.gitattributes"; commit registry
# side <branch> <row>...: a branch from the registry commit with these rows; prints its SHA.
side() { local n=$1; shift; G switch -q -C "$n" u0; rows "$@"; commit "$n"; head_sha; }
# merged <branch> <reviewed> <base>: the reviewed branch after `git merge <base>`; prints the head.
merged() { G switch -q -C "$1" "$2"; G merge -q --no-edit "$3" >/dev/null || echo "merge failed: $1" >&2; head_sha; }
# after <branch> <from> <row>...: the merged head, then edited by hand.
after() { local n=$1 f=$2; shift 2; G switch -q -C "$n" "$f"; rows "$@"; commit "$n"; head_sha; }

upr=$(side upr h a b c P); ubase=$(side ubase h a b c B); um=$(merged um "$upr" "$ubase")
# Each stale() check runs with dev checked out.
stale() { G switch -q dev; check "$@"; }
stale 0 "both append: union merge, checkout without .gitattributes" . '' "$upr" "$um" "$ubase"
stale 0 "both append: union merge, from a subfolder"         app '' "$upr" "$um" "$ubase"
G switch -q u0
check 0 "both append: union merge, checkout with .gitattributes" . '' "$upr" "$um" "$ubase"
h=$(after um-own "$um" h a b c P2 B)
stale 1 "the PR's row changed after the merge"               . 'projects/p/\.ai-setup/classes\.tsv' "$upr" "$h" "$ubase"
h=$(after um-drop "$um" h a b c B)
stale 1 "the PR's row dropped after the merge"               . 'classes\.tsv' "$upr" "$h" "$ubase"
h=$(after um-basedrop "$um" h a b c P)
stale 1 "the base's row dropped after the merge"             . 'classes\.tsv' "$upr" "$h" "$ubase"
h=$(after um-twice "$um" h a b c P P B)
stale 1 "the PR's row twice after the merge"                 . 'classes\.tsv' "$upr" "$h" "$ubase"

pr=$(side upr-edit h aP b c); h=$(merged um-edit "$pr" "$ubase")
stale 0 "the PR edits a row, the base appends elsewhere"     . '' "$pr" "$h" "$ubase"
pr=$(side upr-del h a c); h=$(merged um-del "$pr" "$ubase")
stale 0 "the PR deletes a row, the base appends elsewhere"   . '' "$pr" "$h" "$ubase"

# Union never conflicts, so these merge by themselves and only the row comparison sees them.
pr=$(side upr-last h a b); h=$(merged um-last "$pr" "$ubase")
[ "$(G show "$h:$reg" | tr '\n' ' ')" = 'h a b c B ' ] || { echo "FAIL  0  union no longer brings back the PR's deleted row: $(G show "$h:$reg" | tr '\n' ' ')"; fail=1; }
stale 1 "the PR deletes the last row and union brings it back" . 'rows.projects/p' "$pr" "$h" "$ubase"
bdel=$(side ubase-del h a b); h=$(merged um-bdel "$upr" "$bdel")
stale 1 "the base deletes the last row and union brings it back" . 'rows.projects/p' "$upr" "$h" "$bdel"
pr=$(side upr-both h a b cP); bb=$(side ubase-both h a b cB); h=$(merged um-both "$pr" "$bb")
stale 1 "both edit one row and union keeps both versions"    . 'rows.projects/p' "$pr" "$h" "$bb"

stale 0 "setup: the union head again"                        . '' "$upr" "$um" "$ubase"
G switch -q dev
inject "union merge" "$upr" "$um" "$ubase"

# A checkout's own attributes and the caller's git config never reach the merge.
G switch -q -C code-base dev; edit app/src/b.ts 's/^other 3$/other 3 base/'; commit; cb=$(head_sha)
from code-pr; edit app/src/b.ts 's/^other 3$/other 3 reviewed/'; commit; cp_=$(head_sha)
echo '* merge=union' > "$tmp/union-all"
G switch -q -C code-merged "$cp_"; G -c core.attributesFile="$tmp/union-all" merge -q --no-edit "$cb" >/dev/null || { echo "FAIL  0  setup: no union merge of the code file"; fail=1; }
ch=$(head_sha)
G switch -q dev; cp "$tmp/union-all" "$repo/.gitattributes"
check 1 "code conflict, .gitattributes in the checkout says union" . 'app/src/b\.ts' "$cp_" "$ch" "$cb"
rm "$repo/.gitattributes"; cp "$tmp/union-all" "$repo/.git/info/attributes"
check 1 "code conflict, .git/info/attributes says union"     . 'app/src/b\.ts' "$cp_" "$ch" "$cb"
rm "$repo/.git/info/attributes"; G config core.attributesFile "$tmp/union-all"
check 1 "code conflict, core.attributesFile says union"      . 'app/src/b\.ts' "$cp_" "$ch" "$cb"
G config --unset core.attributesFile
G config merge.default union
check 1 "code conflict, merge.default=union"                 . 'app/src/b\.ts' "$cp_" "$ch" "$cb"
G config --unset merge.default
printf '[merge]\n\tdefault = union\n' > "$tmp/global-union"
export GIT_CONFIG_GLOBAL=$tmp/global-union
check 1 "code conflict, the user's git config says union"    . 'app/src/b\.ts' "$cp_" "$ch" "$cb"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=merge.default GIT_CONFIG_VALUE_0=union
check 1 "code conflict, inherited git -c says union"         . 'app/src/b\.ts' "$cp_" "$ch" "$cb"
unset GIT_CONFIG_COUNT GIT_CONFIG_KEY_0 GIT_CONFIG_VALUE_0

exit $fail
