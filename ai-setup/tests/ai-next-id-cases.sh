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
check "a lock older than 30s (killed holder) is taken over" CLK-1 "$("$bin/ai-next-id" "$t")"
[ ! -e "$t/.next-id.lock" ] && ok "lock is released afterwards" || bad "lock left behind"
mkdir "$t/.next-id.lock"; ( "$bin/ai-next-id" "$t" > "$tmp/held.out" ) & hp=$!; sleep 1
kill -0 $hp 2>/dev/null && [ ! -s "$tmp/held.out" ] && ok "a fresh lock is waited for, not broken" || bad "fresh lock was ignored"
rmdir "$t/.next-id.lock"; wait $hp; check "waiter proceeds once the lock is released" CLK-2 "$(cat "$tmp/held.out")"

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

# ai-ticket-guard: the hook payloads the harness sends.
g() { jq -n --arg t "$1" --arg p "$2" '{tool_name:$t,tool_input:{file_path:$p}}' | "$bin/ai-ticket-guard" | jq -r '.hookSpecificOutput.permissionDecision // empty' 2>/dev/null | sed 's/^$/allow/' | grep . || echo allow; }
check "hook: Write of a taken ID is denied" deny "$(g Write "$t/CLK-5-b.md")"
check "hook: Write over the reserved file is allowed" allow "$(g Write "$t/CLK-5-a.md")"
check "hook: Write of an unused ID is allowed" allow "$(g Write "$t/CLK-8-fresh.md")"
check "hook: Edit is never judged" allow "$(g Edit "$t/CLK-5-b.md")"
check "hook: ordinary file is allowed" allow "$(g Write "$tmp/README.md")"
r=$("$bin/ai-next-id" "$t" mine); check "hook: reserve then Write the same path is allowed" allow "$(g Write "$t/$r-mine.md")"
check "hook: a different slug for a reserved ID is denied" deny "$(g Write "$t/$r-other.md")"

exit $fail
