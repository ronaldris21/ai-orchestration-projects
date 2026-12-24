#!/usr/bin/env bash
# ai-classes on the registry's shape: one row per class, in LC_ALL=C order, so two PRs that each add a
# row merge without a conflict. Builds throwaway folders. $1 is the script under test.
set -uo pipefail
s=${1:-$(cd "$(dirname "$0")/.." && pwd)/bin/ai-classes}
root=$(cd "$(dirname "$0")/../.." && pwd)
tmp=$(mktemp -d); trap 'rm -rf "${tmp:?}"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null GIT_ATTR_NOSYSTEM=1 XDG_CONFIG_HOME="$tmp/xdg"
fail=0
is() { if [ "$2" = "$3" ]; then echo "ok    $1"; else echo "FAIL  $1 (want '$2', got '$3')"; fail=1; fi; }
mkdir -p "$tmp/tickets"
# ticket <status> [class]: the only ticket, with one tag or none.
ticket() { { printf 'status: %s\n' "$1"; if [ -n "${2:-}" ]; then printf -- '- class: %s\n' "$2"; fi; } > "$tmp/tickets/CLK-1-x.md"; }
# run <registry>: "<exit> <output on one line>"
run() { local out rc; out=$("$s" "$tmp/tickets" "$1" 2>&1); rc=$?; echo "$rc $(tr '\n' ';' <<<"$out")"; }
reg=$tmp/classes.tsv
# registry <class>...: one row each, under a comment line.
registry() { local c; { printf '# class\taliases\tenforcer\n'; for c in "$@"; do printf '%s\t-\tnone\n' "$c"; done; } > "$reg"; }

ticket in-progress one
registry one two
is "a registry with one row per class, in order, passes" "0 ;" "$(run "$reg")"
registry one two two
is "two rows for one class fail and name it" "1 DUPLICATE two;" "$(run "$reg")"
registry one one one
is "the same row three times is named once" "1 DUPLICATE one;" "$(run "$reg")"
registry one two six ten
is "only the first row out of order is named" "1 UNSORTED six;" "$(run "$reg")"
registry one two one
is "a second row for a class further down is a duplicate" "1 DUPLICATE one;" "$(run "$reg")"
registry one two two six
is "a duplicate and a row out of order are both named" "1 DUPLICATE two;UNSORTED six;" "$(run "$reg")"
registry 9 10 one
is "all-digit names are compared as text" "1 UNSORTED 10;" "$(run "$reg")"
registry one two
printf 'two\tx\tnone\none\t-\tnone\none\t-\tnone\n' > "$tmp/classes.local.tsv"
is "local rows are neither sorted nor counted (the tracked row wins)" "0 ;" "$(run "$reg")"
rm "$tmp/classes.local.tsv"

# With no closed ticket and no tag, and with every ticket closed, the registry is still judged.
for state in "in-progress" "done"; do
  ticket "$state"
  registry one two
  is "$state ticket, no tag: a clean registry passes" "0 ;" "$(run "$reg")"
  registry two one one
  is "$state ticket, no tag: both problems are named" "1 UNSORTED one;DUPLICATE one;" "$(run "$reg")"
done

# Two branches that each add a row in its place, from each project's own registry (a fixture without one).
reals=()
for real in "$root"/projects/*/.ai-setup/classes.tsv; do
  [ -f "$real" ] || continue
  ticket in-progress "$(awk -F'\t' '!/^#/ && NF { print $1; exit }' "$real")"
  is "${real#"$root"/}: passes" "0 ;" "$(run "$real")"
  # The merge below needs rows between the two new ones.
  if [ "$(grep -cvE '^(#|$)' "$real")" -ge 8 ]; then reals+=("$real"); fi
done
if [ ${#reals[@]} = 0 ]; then
  registry b d f h j l n p; mv "$reg" "$tmp/fixture.tsv"; reals=("$tmp/fixture.tsv")
fi

f=projects/p/.ai-setup/classes.tsv
G() { git -C "$repo" "$@"; }
commit() { G add -A; G commit -qm c; }
# insert <class>: a row before the first one that sorts after it, which is its place in a sorted file.
insert() { LC_ALL=C awk -F'\t' -v c="$1" '!put && !/^#/ && NF && ($1 "") > c { print c "\t-\tnone"; put = 1 } { print }
  END { if (!put) print c "\t-\tnone" }' "$repo/$f" > "$tmp/edit" && cp "$tmp/edit" "$repo/$f"; }
append() { printf '%s\t-\tnone\n' "$1" >> "$repo/$f"; }
# join <how> <class> <class>: two branches that each add one row that way, then a real `git merge`.
join() {
  G switch -q -C a main; "$1" "$2"; commit; G switch -q -C b main; "$1" "$3"; commit
  G switch -q -C joined a
  if G merge -q --no-edit b >/dev/null 2>&1; then echo clean; else echo conflict; G merge --abort; fi
}
n=0
for real in "${reals[@]}"; do
  name=${real#"$root"/}; name=${name#"$tmp"/}; n=$((n + 1)); repo=$tmp/repo$n
  git init -q -b main "$repo"; G config user.email t@t; G config user.name t
  mkdir -p "$repo/${f%/*}"; cp "$real" "$repo/$f"; commit
  keys=$(grep -vE '^(#|$)' "$real" | cut -f1 | LC_ALL=C sort); count=$(grep -c . <<<"$keys")
  one=$(sed -n "$((count / 4))p" <<<"$keys")-zz-case; two=$(sed -n "$((count / 2))p" <<<"$keys")-zz-case
  is "$name: two branches that each add a row in its place merge cleanly" clean "$(join insert "$one" "$two")"
  is "$name: both rows are there once" "1 1" "$(grep -c "^$one	" "$repo/$f") $(grep -c "^$two	" "$repo/$f")"
  ticket in-progress "$one"
  is "$name: and ai-classes accepts the merged registry" "0 ;" "$(run "$repo/$f")"
  is "$name: the same two rows appended at the end conflict" conflict "$(join append "$one" "$two")"
done

# A merge attribute that keeps both sides, or names a custom driver, would change what a merge here does
# and may not apply on GitHub: no tracked file has one.
attrs=$(git -C "$root" ls-files -z | git -C "$root" check-attr --stdin -z merge | tr '\0' '\n') || attrs=""
is "git could read the repository's attributes" yes "$([ -n "$attrs" ] && echo yes || echo no)"
is "no tracked file has a merge strategy of its own" "" \
  "$(awk 'NR % 3 == 1 { p = $0 } NR % 3 == 0 && !/^(unspecified|set|unset)$/ { print p ": " $0 }' <<<"$attrs" | head -5)"
exit $fail
