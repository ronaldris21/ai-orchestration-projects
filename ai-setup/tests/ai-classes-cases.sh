#!/usr/bin/env bash
# ai-classes on a duplicate class key, and the union merge of classes.tsv that can make one. Builds
# throwaway folders. $1 is the script under test.
set -uo pipefail
s=${1:-$(cd "$(dirname "$0")/.." && pwd)/bin/ai-classes}
root=$(cd "$(dirname "$0")/../.." && pwd)
tmp=$(mktemp -d); trap 'rm -rf "${tmp:?}"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
fail=0
is() { if [ "$2" = "$3" ]; then echo "ok    $1"; else echo "FAIL  $1 (want '$2', got '$3')"; fail=1; fi; }
mkdir -p "$tmp/tickets"
# ticket <class>: the only ticket, open and with one tag.
ticket() { printf 'status: in-progress\n- class: %s\n' "$1" > "$tmp/tickets/CLK-1-x.md"; }
# run <registry>: "<exit> <output on one line>"
run() { local out rc; out=$("$s" "$tmp/tickets" "$1" 2>&1); rc=$?; echo "$rc $(tr '\n' ';' <<<"$out")"; }
reg=$tmp/classes.tsv
t=$'\t'
ticket one

printf '# class\taliases\tenforcer\none\t-\tbin/a\ntwo\t-\tnone\n' > "$reg"
is "a registry with one row per class passes" "0 ;" "$(run "$reg")"
printf 'one\t-\tbin/a\ntwo\ta\tnone\ntwo\tb\tbin/b\n' > "$reg"
is "two rows for one class fail and name it" "1 DUPLICATE two;" "$(run "$reg")"
printf 'one\t-\tbin/a\none\t-\tbin/a\none\t-\tbin/a\n' > "$reg"
is "the same row three times is named once" "1 DUPLICATE one;" "$(run "$reg")"
printf 'one\t-\tbin/a\n' > "$reg"; printf 'one\tx\tnone\n' > "$tmp/classes.local.tsv"
is "a local row for a tracked class is no duplicate (the tracked row wins)" "0 ;" "$(run "$reg")"
rm "$tmp/classes.local.tsv"

found=0
for real in "$root"/projects/*/.ai-setup/classes.tsv; do
  [ -f "$real" ] || continue
  found=1; ticket "$(awk -F'\t' '!/^#/ && NF { print $1; exit }' "$real")"
  is "${real#"$root"/}: no duplicate class" "0 ;" "$(run "$real")"
done
is "a project registry was checked" 1 "$found"

printf 'status: in-progress\n' > "$tmp/tickets/CLK-1-x.md"; printf 'one\t-\tbin/a\n' > "$reg"
is "no closed ticket and no tag at all: a clean registry passes" "0 ;" "$(run "$reg")"
printf 'one\t-\tbin/a\none\t-\tnone\n' > "$reg"
is "and a duplicate is still named" "1 DUPLICATE one;" "$(run "$reg")"
ticket one

# The repository's own .gitattributes, on a temp repo.
repo=$tmp/repo; f=projects/p/.ai-setup/classes.tsv
G() { git -C "$repo" "$@"; }
git init -q -b main "$repo"; G config user.email t@t; G config user.name t
mkdir -p "$repo/${f%/*}"; cp "$root/.gitattributes" "$repo/.gitattributes"
commit() { G add -A; G commit -qm c; }
printf 'one\t-\tbin/a\ntwo\t-\tnone\n' > "$repo/$f"; commit
# branch <name> <file content>
branch() { G switch -q -C "$1" main; printf '%b' "$2" > "$repo/$f"; commit; }
# join <ours> <theirs>: a real `git merge`; prints clean or conflict.
join() { G switch -q -C joined "$1"; if G merge -q --no-edit "$2" >/dev/null 2>&1; then echo clean; else echo conflict; G merge --abort; fi; }

base='one\t-\tbin/a\ntwo\t-\tnone\n'
branch a "${base}from-a\t-\tnone\n"; branch b "${base}from-b\t-\tnone\n"
is "two branches that each append a row merge cleanly" clean "$(join a b)"
is "both rows are there once" "one two from-a from-b " "$(cut -f1 "$repo/$f" | tr '\n' ' ')"
ticket one
is "and the merged registry passes" "0 ;" "$(run "$repo/$f")"
branch c 'one\t-\tbin/a\ntwo\t-\tbin/c\n'; branch d 'one\t-\tbin/a\ntwo\t-\tbin/d\n'
is "two branches that edit one row also merge cleanly" clean "$(join c d)"
is "and ai-classes names the row union kept twice" "1 DUPLICATE two;" "$(run "$repo/$f")"

# union applies to the projects' classes.tsv and to no other file.
is "union: a project's classes.tsv" "union" "$(G check-attr merge -- "$f" | awk '{ print $NF }')"
for other in classes.tsv .ai-setup/classes.tsv "$f.bak" projects/p/classes.tsv projects/p/q/.ai-setup/classes.tsv \
  x/projects/p/.ai-setup/classes.tsv projects/p/.ai-setup/config.json ai-setup/bin/ai-classes pnpm-lock.yaml; do
  is "no union: $other" "unspecified" "$(G check-attr merge -- "$other" | awk '{ print $NF }')"
done
is "this repository's tracked files with a merge attribute" "" \
  "$(git -C "$root" ls-files | git -C "$root" check-attr --stdin merge | grep -v ': merge: unspecified$' | grep -vE '^projects/[^/]+/\.ai-setup/classes\.tsv: merge: union$' || true)"
exit $fail
