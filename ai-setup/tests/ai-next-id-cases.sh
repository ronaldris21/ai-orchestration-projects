#!/usr/bin/env bash
# Expected: every case prints ok; exits 1 on any FAIL.
# ai-next-id allocates unique IDs under concurrency; ai-ticket-check and ai-ticket-guard refuse a second file for an ID.
set -uo pipefail
bin="$(cd "$(dirname "$0")/../bin" && pwd)"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
fail=0
ok() { printf 'ok    %s\n' "$1"; }
bad() { printf 'FAIL  %s\n' "$1"; fail=1; }
check() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (want '$2', got '$3')"; fi; }
# project <name> <prefix>: a project folder with config and an empty tickets dir.
project() { mkdir -p "$tmp/$1/.ai-setup/tickets/archive"; echo "{\"ticketPrefix\":\"$2\"}" > "$tmp/$1/.ai-setup/config.json"; echo "$tmp/$1/.ai-setup/tickets"; }

# Sequential: above the highest ID in the directory and in archive/, reserving the file.
t=$(project seq CLK); touch "$t/CLK-9-a.md" "$t/archive/CLK-120-b.md" "$t/CLK-12-c.md" "$t/OTHER-500-x.md"
check "next is above archive and dir highest, other prefixes ignored" CLK-121 "$("$bin/ai-next-id" "$t" "My New Slug!")"
[ -f "$t/CLK-121-my-new-slug.md" ] && ok "reserves <ID>-<slug>.md with a clean slug" || bad "reserved file missing"
check "reserved stub names its ID" "id: CLK-121" "$(sed -n 2p "$t/CLK-121-my-new-slug.md")"
check "second call is the next number" CLK-122 "$("$bin/ai-next-id" "$t")"
[ -f "$t/CLK-122-reserved.md" ] && ok "slug defaults to reserved" || bad "default slug file missing"
rm "$t/CLK-122-reserved.md"
check "a deleted ticket's ID is not handed out again" CLK-123 "$("$bin/ai-next-id" "$t")"

# 1 and 10 are different IDs: CLK-1-* must not hide CLK-10-*.
t=$(project prefixbleed CLK); touch "$t/CLK-10-a.md"
check "CLK-1 vs CLK-10 prefixes do not collide" CLK-11 "$("$bin/ai-next-id" "$t")"

# Empty dir starts at 1; no config falls back to the prefix the tickets share.
t=$(project empty XYZ)
check "first ID in an empty directory" XYZ-1 "$("$bin/ai-next-id" "$t")"
mkdir -p "$tmp/noconf/tickets"; touch "$tmp/noconf/tickets/AB-4-x.md" "$tmp/noconf/tickets/AB-5-y.md" "$tmp/noconf/tickets/Z-9-z.md"
check "no config: prefix copied from existing tickets" AB-6 "$("$bin/ai-next-id" "$tmp/noconf/tickets")"
mkdir -p "$tmp/bare/tickets"
"$bin/ai-next-id" "$tmp/bare/tickets" >/dev/null 2>&1; check "no config and no tickets: exit 2" 2 $?

# A dead holder's lock is cleared instead of blocking forever.
t=$(project stale CLK); mkdir "$t/.next-id.lock"; touch -t 202001010000 "$t/.next-id.lock"
check "an old lock with no holder (killed process) is taken over" CLK-1 "$("$bin/ai-next-id" "$t")"
[ ! -e "$t/.next-id.lock" ] && ok "lock is released afterwards" || bad "lock left behind"
# mins_ago <n>: a touch -t stamp n minutes back (BSD and GNU date differ, touch -t does not).
mins_ago() { local e=$(( $(date +%s) - $1 * 60 )); date -d "@$e" +%Y%m%d%H%M 2>/dev/null || date -r "$e" +%Y%m%d%H%M; }
mkdir "$t/.next-id.lock"; echo 99999999 > "$t/.next-id.lock/pid"; touch -t "$(mins_ago 3)" "$t/.next-id.lock"
check "a 3-minute-old lock whose pid is dead is taken over" CLK-2 "$("$bin/ai-next-id" "$t")"
sleep 300 & live=$!
mkdir "$t/.next-id.lock"; echo $live > "$t/.next-id.lock/pid"; touch -t "$(mins_ago 3)" "$t/.next-id.lock"
( "$bin/ai-next-id" "$t" > "$tmp/live.out" 2>&1 ) & lp=$!; sleep 2
kill -0 $lp 2>/dev/null && [ ! -s "$tmp/live.out" ] && ok "a 3-minute-old lock whose holder is alive (stalled) is kept" || bad "stalled holder lost its lock"
kill $live; wait $live 2>/dev/null; wait $lp; check "waiter takes it once the holder is gone" CLK-3 "$(cat "$tmp/live.out")"
touch -t "$(mins_ago 20)" "$t/.next-id.lock" 2>/dev/null; rm -rf "$t/.next-id.lock"
mkdir "$t/.next-id.lock"; ( "$bin/ai-next-id" "$t" > "$tmp/held.out" ) & hp=$!; sleep 1
kill -0 $hp 2>/dev/null && [ ! -s "$tmp/held.out" ] && ok "a fresh lock is waited for, not broken" || bad "fresh lock was ignored"
rmdir "$t/.next-id.lock"; wait $hp; check "waiter proceeds once the lock is released" CLK-4 "$(cat "$tmp/held.out")"

# The collision the tool exists for: 10 callers at once get 10 distinct IDs, and each ID has its file.
t=$(project par CLK); touch "$t/CLK-50-a.md"
for i in $(seq 1 10); do "$bin/ai-next-id" "$t" "agent-$i" > "$tmp/par.$i" & done; wait
ids=$(cat "$tmp"/par.* | sort -u | wc -l | tr -d ' ')
check "10 parallel allocations give 10 distinct IDs" 10 "$ids"
check "IDs are the 10 numbers after the highest" "CLK-51 CLK-52 CLK-53 CLK-54 CLK-55 CLK-56 CLK-57 CLK-58 CLK-59 CLK-60" "$(cat "$tmp"/par.* | sort -t- -k2 -n | tr '\n' ' ' | sed 's/ $//')"
check "each allocation created its file" 11 "$(ls "$t" | grep -c '^CLK-')"
check "no duplicate IDs on disk" 0 "$("$bin/ai-ticket-check" "$t" >/dev/null; echo $?)"

# The same with 30 callers, to make a lost race likely if the lock were missing.
t=$(project par30 CLK)
for i in $(seq 1 30); do "$bin/ai-next-id" "$t" > "$tmp/p30.$i" & done; wait
check "30 parallel allocations give 30 distinct IDs" 30 "$(cat "$tmp"/p30.* | sort -u | wc -l | tr -d ' ')"

# ai-ticket-check: duplicates on disk, and a new file whose ID is taken.
t=$(project chk CLK); touch "$t/CLK-5-a.md" "$t/archive/CLK-6-old.md" "$t/CLK-6-new.md" "$t/CLK-7-only.md"
out=$("$bin/ai-ticket-check" "$t"); rc=$?
check "duplicate scan exits 1" 1 $rc
check "duplicate scan names the ID and both files" "DUPLICATE CLK-6: CLK-6-new.md CLK-6-old.md" "$out"
rm "$t/CLK-6-new.md"; "$bin/ai-ticket-check" "$t" >/dev/null; check "clean directory exits 0" 0 $?
"$bin/ai-ticket-check" --new "$t/CLK-5-b.md" >/dev/null; check "--new: ID held by another file is refused" 1 $?
"$bin/ai-ticket-check" --new "$t/CLK-6-b.md" >/dev/null; check "--new: ID held in archive/ is refused" 1 $?
"$bin/ai-ticket-check" --new "$t/CLK-5-a.md" >/dev/null; check "--new: overwriting the same file is allowed" 0 $?
"$bin/ai-ticket-check" --new "$t/CLK-8-fresh.md" >/dev/null; check "--new: an unused ID is allowed" 0 $?
"$bin/ai-ticket-check" --new "$t/CLK-50-x.txt" >/dev/null; check "--new: a non-ticket file is ignored" 0 $?
"$bin/ai-ticket-check" --new "$tmp/CLK-5-b.md" >/dev/null; check "--new: a file outside a tickets dir is ignored" 0 $?
msg=$("$bin/ai-ticket-check" --new "$t/CLK-5-b.md"); grep -q 'ai-next-id' <<<"$msg" && ok "--new: refusal points at ai-next-id" || bad "refusal lacks the fix"

if command -v jq >/dev/null; then
# ai-ticket-guard: the hook payloads the harness sends.
g() { jq -n --arg t "$1" --arg p "$2" '{tool_name:$t,tool_input:{file_path:$p}}' | "$bin/ai-ticket-guard" | jq -r '.hookSpecificOutput.permissionDecision // empty' 2>/dev/null | sed 's/^$/allow/' | grep . || echo allow; }
check "hook: Write of a taken ID is denied" deny "$(g Write "$t/CLK-5-b.md")"
check "hook: Write over the reserved file is allowed" allow "$(g Write "$t/CLK-5-a.md")"
check "hook: Write of an unused ID is allowed" allow "$(g Write "$t/CLK-8-fresh.md")"
check "hook: Edit is never judged" allow "$(g Edit "$t/CLK-5-b.md")"
check "hook: ordinary file is allowed" allow "$(g Write "$tmp/README.md")"
r=$("$bin/ai-next-id" "$t" mine); check "hook: reserve then Write the same path is allowed" allow "$(g Write "$t/$r-mine.md")"
check "hook: a different slug for a reserved ID is denied" deny "$(g Write "$t/$r-other.md")"
fi

# Portability: no stat, xargs or jq needed. Shims behave like GNU where it differs (stat -f prints junk and fails,
# xargs without -r runs the command on empty input and exits 123); the scripts must not call them.
shim=$tmp/shim; mkdir -p "$shim"
printf '#!/bin/sh\necho "File: junk"; exit 1\n' > "$shim/stat"; printf '#!/bin/sh\nexit 123\n' > "$shim/xargs"; chmod +x "$shim/stat" "$shim/xargs"
t=$(project gnu CLK); touch "$t/CLK-5-a.md"; mkdir "$t/.next-id.lock"; touch -t "$(mins_ago 3)" "$t/.next-id.lock"
check "GNU-like stat and xargs: stale takeover works" CLK-6 "$(PATH="$shim:$PATH" "$bin/ai-next-id" "$t")"
for i in 1 2 3 4 5 6 7 8; do PATH="$shim:$PATH" "$bin/ai-next-id" "$t" > "$tmp/gnu.$i" & done; wait
check "GNU-like stat and xargs: 8 parallel allocations are distinct" 8 "$(cat "$tmp"/gnu.* | sort -u | wc -l | tr -d ' ')"
PATH="$shim:$PATH" "$bin/ai-ticket-check" --new "$t/CLK-99-fresh.md" >/dev/null; check "GNU-like xargs: --new of an unused ID exits 0" 0 $?
PATH="$shim:$PATH" "$bin/ai-ticket-check" --new "$t/CLK-5-b.md" >/dev/null; check "GNU-like xargs: --new of a taken ID exits 1" 1 $?

# The archive rule: a superseded plan kept under archive/ does not hold its live ticket's ID.
t=$(project sup CLK); touch "$t/CLK-85-live.md" "$t/archive/CLK-85-plan-v1-superseded-2026-12-09.md"
"$bin/ai-ticket-check" "$t" >/dev/null; check "archived -superseded- file is not a duplicate" 0 $?
touch "$t/archive/CLK-85-other.md"; "$bin/ai-ticket-check" "$t" >/dev/null; check "other archived files with the ID still are" 1 $?
check "ai-next-id still counts the superseded file's number" CLK-86 "$("$bin/ai-next-id" "$t")"
"$bin/ai-next-id" "$tmp/does-not-exist" >/dev/null 2>&1; check "a mistyped tickets dir is an error, not created" 2 $?
[ ! -e "$tmp/does-not-exist" ] && ok "mistyped dir not created" || bad "mistyped dir was created"

# Without a tickets dir the tracker is the current folder's; AI_SETUP_TICKETS naming another project's is refused.
# repo <name> <prefix>: a git repository that holds one project; prints its path, resolved.
repo() { git init -q "$tmp/$1"; mkdir -p "$tmp/$1/.ai-setup" "$tmp/$1/src"; echo "{\"ticketPrefix\":\"$2\"}" > "$tmp/$1/.ai-setup/config.json"; (cd "$tmp/$1" && pwd -P); }
# from <folder> <AI_SETUP_TICKETS or -> <ai-next-id args...>: sets $out and $rc.
from() { local d=$1 e=$2; shift 2
  out=$(cd "$d" && unset AI_SETUP_TICKETS AI_SETUP_PROJECT GIT_DIR GIT_COMMON_DIR GIT_WORK_TREE && { [ "$e" = - ] || export AI_SETUP_TICKETS="$e"; } && "$bin/ai-next-id" "$@" 2>&1); rc=$?; }
a=$(repo here AA); b=$(repo there BB); at=$a/.ai-setup/tickets bt=$b/.ai-setup/tickets; mkdir -p "$at" "$bt"
from "$a/src" - "" one; check "an empty tickets dir: the current folder's tracker" "0 AA-1" "$rc $out"
from "$a" -; check "no argument at all: the same, slug reserved" "0 AA-2" "$rc $out"
[ -f "$at/AA-2-reserved.md" ] && ok "reserved in the current folder's tracker" || bad "AA-2 is not in $at"
for args in "$bt" ""; do
  from "$a" "$bt" "$args" x; label="AI_SETUP_TICKETS of another project, argument '${args:+its value}'"
  check "$label: refused" 2 "$rc"
  [[ "$out" == *"$bt"* && "$out" == *"$at"* ]] && ok "$label: both trackers are named" || bad "$label: '$out'"
done
check "nothing was reserved by a refusal" "2 0" "$(ls "$at" | grep -c .) $(ls "$bt" | grep -c .)"
from "$a" "$bt" "$at" y; check "the current folder's tracker by path is accepted" "0 AA-3" "$rc $out"
from "$a" "$at" "$at" z; check "AI_SETUP_TICKETS of the current project is accepted" "0 AA-4" "$rc $out"
mkdir "$tmp/outside"
from "$tmp/outside" "$bt" "$bt" w; check "outside any project the given tracker is used, as before" "0 BB-1" "$rc $out"
from "$tmp/outside" - "" v; check "outside any project and without a tracker: exit 2" 2 "$rc"
[[ "$out" == *"project folder"* ]] && ok "and it says where to run it" || bad "message: '$out'"

if command -v jq >/dev/null; then
# The hook fails open: only exit 1 with a reason denies.
t=$(project fo CLK); touch "$t/CLK-5-a.md"
hook=$tmp/hookbin; mkdir -p "$hook"; cp "$bin/ai-ticket-guard" "$hook/"
fo() { jq -n --arg p "$1" '{tool_name:"Write",tool_input:{file_path:$p}}' | "$hook/ai-ticket-guard" | jq -r '.hookSpecificOutput.permissionDecision // empty' 2>/dev/null | grep . || echo allow; }
check "hook: check missing -> allow" allow "$(fo "$t/CLK-5-b.md")"
cp "$bin/ai-ticket-check" "$hook/"; chmod -x "$hook/ai-ticket-check"
check "hook: check not executable -> allow" allow "$(fo "$t/CLK-5-b.md")"
printf '#!/bin/sh\nexit 123\n' > "$hook/ai-ticket-check"; chmod +x "$hook/ai-ticket-check"
check "hook: check exits 123 -> allow" allow "$(fo "$t/CLK-5-b.md")"
printf '#!/bin/sh\nexit 1\n' > "$hook/ai-ticket-check"
check "hook: exit 1 with no reason -> allow" allow "$(fo "$t/CLK-5-b.md")"
cp "$bin/ai-ticket-check" "$hook/"
check "hook: real check says taken -> deny" deny "$(fo "$t/CLK-5-b.md")"
else echo "skip  hook cases (jq not installed)"; fi

exit $fail
