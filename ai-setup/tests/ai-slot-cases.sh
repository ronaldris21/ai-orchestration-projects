#!/usr/bin/env bash
# ai-slot: refuses remote-looking branch arguments (origin/x, remotes/x, refs/x, any remote-tracking ref)
# and still leases for bare names, waits on a full pool (exit 75), and seeds the slot's secret files.
# Throwaway repo plus a fake treehouse, so no real pool slot is used.
set -uo pipefail
bin="$(cd "$(dirname "$0")/../bin" && pwd)/ai-slot"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
cd "$tmp" || exit 1   # git -C "" means the current folder: an empty slot path must never reach the caller's checkout
repo=$tmp/repo
G() { git -C "$repo" "$@"; }
git init -q --bare "$tmp/origin.git"
git init -q -b dev "$repo"; G config user.email t@t; G config user.name t; G remote add origin "$tmp/origin.git"
echo base > "$repo/README.md"; G add -A; G commit -qm base; G push -q origin dev
G branch testing; G push -q origin testing; G branch -D testing >/dev/null
G remote add upstream "$tmp/origin.git"; G fetch -q upstream; G config checkout.defaultRemote origin

# A full pool, as treehouse words it (stderr, exit 1 like its other failures): v3.1.8's answer, the older text, and two
# more taken from v3.1.8's format strings.
full_now="all 2 worktrees are in use or dirty (max_trees = 2). Run 'treehouse status' to see details, or increase max_trees in treehouse.toml"
full_old="all 2 worktrees are in use, dirty, or locked (max_trees = 2). Run 'treehouse status' to see them."
full_clone="all 2 worktrees are in use, dirty, or not provably this clone's (1 belong to another clone; 0 whose clone identity cannot be verified; max_trees = 2). A worktree is reused only by the clone it belongs to"
full_backend="all 2 worktrees are in use, dirty, or hold the other backend's worktrees (1 jj-flavored; the repository selects git). Run 'treehouse status' to see details, destroy old-flavor worktrees to migrate the pool, or increase max_trees in treehouse.toml"
export FAKE_FULL_TEXT="$full_now"

mkdir -p "$tmp/bin"
cat > "$tmp/bin/treehouse" <<'EOS'
#!/usr/bin/env bash
echo "$*" >> "${FAKE_ARGV:-/dev/null}"
if [ "$1" = status ]; then [ -f "${FAKE_STATUS:-}" ] || exit 1; cat "$FAKE_STATUS"; exit 0; fi
if [ "$1" = return ]; then
  eval "${FAKE_ON_RETURN:-:}"                                          # what somebody else does just before the return
  [ -z "${FAKE_RETURN_FAIL:-}" ] || { echo "not returned" >&2; exit 1; }
  [ -n "${FAKE_RETURN_STAYS:-}" ] || git -C "$2" switch -q --detach      # as the real one: the slot leaves its branch
  exit
fi
[ "$1" = get ] || exit 1
[ -z "${FAKE_ANSWER:-}" ] || { echo "$FAKE_ANSWER"; exit 0; }
if [ -n "${FAKE_FAIL:-}" ]; then echo "$FAKE_FAIL" >&2; exit 1; fi
if [ -n "${FAKE_FULL_UNTIL:-}" ] && [ "$(grep -c '^get' "$FAKE_ARGV")" -lt "$FAKE_FULL_UNTIL" ]; then
  echo "$FAKE_FULL_TEXT" >&2; exit 1
fi
base=dev branch=""
while [ $# -gt 0 ]; do case $1 in --base) base=$2; shift ;; -b) branch=$2; shift ;; esac; shift; done
dir=$(mktemp -d "$FAKE_POOL/wt.XXXXXX")
from=origin/; [ -n "$(git remote)" ] || from=refs/heads/                # as the real one: no remote, so the local branch
if [ -n "$branch" ]; then git worktree add -q -b "$branch" "$dir" "$from$base"; else git worktree add -q --detach "$dir" "${from}dev"; fi
eval "${FAKE_ON_GET:-:}"                                                # what goes wrong right after the lease
echo "$dir"
EOS
chmod +x "$tmp/bin/treehouse"; mkdir -p "$tmp/pool"
export TREEHOUSE="$tmp/bin/treehouse" FAKE_POOL="$tmp/pool"
export AI_SLOT_WAIT_BASE=0.1 AI_SLOT_WAIT_CAP=0.2
unset AI_SLOT_WAIT_MAX AI_SLOT_INCLUDE

fail=0
ok() { printf 'ok    %s\n' "$1"; }
bad() { printf 'FAIL  %s\n' "$1"; fail=1; }
run() { (cd "$repo" && "$bin" "$@" 2>"$tmp/err"); }
refuses() { local label=$1 branch=$2 out
  out=$(run "$branch" holder); local rc=$?
  if [ $rc -ne 0 ] && [ -z "$out" ] && grep -q "bare name" "$tmp/err" && grep -q "git checkout --detach" "$tmp/err" \
     && ! G show-ref --verify --quiet "refs/heads/$branch" && ! G show-ref --verify --quiet "refs/heads/${branch#refs/heads/}"; then
    ok "refuses $label"; else bad "refuses $label (rc=$rc, out='$out', err: $(tr '\n' ' ' < "$tmp/err"))"; fi; }

refuses "origin/testing"               origin/testing
refuses "remotes/origin/testing"       remotes/origin/testing
refuses "refs/heads/feature"           refs/heads/feature
refuses "refs/remotes/origin/testing"  refs/remotes/origin/testing
refuses "remote-tracking ref upstream/testing" upstream/testing
if G show-ref --verify --quiet refs/heads/origin/testing; then bad "no local branch literally named origin/testing"; else ok "no local branch literally named origin/testing"; fi

slot=$(run t/T-1-new dev) && [ -d "$slot" ] && [ "$(G -C "$slot" branch --show-current)" = t/T-1-new ] \
  && ok "new branch t/T-1-new is leased" || bad "new branch t/T-1-new is leased ($(cat "$tmp/err"))"
slot=$(run testing holder) && [ -d "$slot" ] && [ "$(G -C "$slot" branch --show-current)" = testing ] \
  && ok "bare name testing (exists on origin) is leased" || bad "bare name testing is leased ($(cat "$tmp/err"))"
G push -q origin t/T-1-new
slot=$(run t/T-2-stacked holder t/T-1-new) && [ -d "$slot" ] \
  && ok "stacked base argument still works" || bad "stacked base argument still works ($(cat "$tmp/err"))"
slot=$(run t/T-3-ob holder origin/dev) && [ -d "$slot" ] \
  && ok "base may carry an origin/ prefix" || bad "base may carry an origin/ prefix ($(cat "$tmp/err"))"
# Waiting on a full pool. Rows count attempts and read the printed delay: wall time measures the machine.
ms() { jq -n 'now * 1000 | floor'; }
gets() { grep -c '^get' "$FAKE_ARGV" 2>/dev/null; }
q=$repo/.git/ai-slot-queue
queued() { ls "$q" 2>/dev/null | grep -c .; }
# wait_queued <n> <pid>: until n waiters are queued, however long that takes, unless that waiter has exited.
wait_queued() { while [ "$(queued)" -lt "$1" ]; do kill -0 "$2" 2>/dev/null || return 1; sleep 0.1; done; }
export FAKE_ARGV="$tmp/argv"

: > "$FAKE_ARGV"; out=$(FAKE_FULL_UNTIL=3 run t/W-1 h1); rc=$?
if [ $rc -eq 0 ] && [ -d "$out" ] && [ "$(printf '%s\n' "$out" | grep -c .)" = 1 ] && grep -q '#1 of 1' "$tmp/err" && grep -q 'holder h1' "$tmp/err" && [ "$(gets)" = 3 ] && [ "$(queued)" = 0 ]; then
  ok "S1 full twice then a lease: waits, prints only the path"; else bad "S1 full twice then a lease (rc=$rc out='$out' gets=$(gets) err: $(cat "$tmp/err"))"; fi

: > "$FAKE_ARGV"; out=$(AI_SLOT_WAIT_MAX=1 FAKE_FULL_UNTIL=99999 run t/W-2 h2); rc=$?
if [ $rc -eq 75 ] && [ -z "$out" ] && grep -q BLOCKED "$tmp/err" && grep -q 'never improvise a worktree' "$tmp/err" && [ "$(queued)" = 0 ]; then
  ok "S2 always full: exit 75, BLOCKED, no queue file left"; else bad "S2 always full (rc=$rc queued=$(queued) err: $(cat "$tmp/err"))"; fi

: > "$FAKE_ARGV"; out=$(FAKE_FAIL="no origin remote" run t/W-3 h3); rc=$?
if [ $rc -eq 1 ] && [ -z "$out" ] && [ "$(gets)" = 1 ] && ! grep -q 'pool full' "$tmp/err" && grep -q 'no origin remote' "$tmp/err"; then
  ok "S3 another treehouse failure is not retried"; else bad "S3 another treehouse failure (rc=$rc gets=$(gets) err: $(cat "$tmp/err"))"; fi

# No deadline to race: the first waiter stays queued until it is killed, and the second is leased on its second try.
(cd "$repo" && FAKE_ARGV="$tmp/argv.a" FAKE_FULL_UNTIL=99999 exec "$bin" t/W-4a ha >/dev/null 2>"$tmp/err.a") & pa=$!
wait_queued 1 $pa; sleep 1.1
: > "$tmp/argv.b"; out=$(FAKE_ARGV="$tmp/argv.b" FAKE_FULL_UNTIL=2 run t/W-4b hb); rc=$?
kill $pa; wait $pa
if [ $rc -eq 0 ] && grep -q '#2 of 2' "$tmp/err" && [ "$(queued)" = 0 ]; then ok "S4 the second waiter is #2 of 2"; else bad "S4 the second waiter (rc=$rc queued=$(queued) err: $(cat "$tmp/err"))"; fi

: > "$FAKE_ARGV"; mkdir -p "$q"; dead=$(sh -c 'echo $$')
stale=$q/$(printf '%012d-%08d' $(($(date +%s) - 5)) "$dead"); echo x > "$stale"
out=$(FAKE_FULL_UNTIL=2 run t/W-5 h5); rc=$?
if [ $rc -eq 0 ] && grep -q '#1 of 1' "$tmp/err" && [ ! -e "$stale" ]; then ok "S5 a dead waiter's file is dropped"; else bad "S5 stale queue file (rc=$rc err: $(cat "$tmp/err"))"; fi

: > "$FAKE_ARGV"; out=$(AI_SLOT_WAIT_MAX=0 run t/W-6 h6); rc=$?
if [ $rc -eq 75 ] && [ -z "$out" ] && [ "$(gets)" = 0 ]; then ok "S6 AI_SLOT_WAIT_MAX=0 gives up without trying"; else bad "S6 MAX=0 (rc=$rc gets=$(gets))"; fi

# The sleep is at least 24 s here, so an exit within the 10 s of a hook timeout did not wait for it.
: > "$FAKE_ARGV"
(cd "$repo" && AI_SLOT_WAIT_MAX=60 AI_SLOT_WAIT_BASE=30 AI_SLOT_WAIT_CAP=30 FAKE_FULL_UNTIL=99999 exec "$bin" t/W-7 h7 >"$tmp/out.7" 2>"$tmp/err.7") & p7=$!
wait_queued 1 $p7; start=$(ms); kill -TERM $p7; wait $p7; rc=$?; took=$(($(ms) - start))
if [ $rc -eq 143 ] && [ "$took" -lt 10000 ] && [ "$(queued)" = 0 ]; then ok "S7 SIGTERM during the wait exits and removes the queue file"; else bad "S7 SIGTERM (rc=$rc took=${took}ms queued=$(queued))"; fi

# A 600 s backoff with under 60 s left, and a sleep that returns at once: the printed delay is what is left, and no try
# follows that sleep, whatever the clock then reads. The 60 s only has to cover ai-slot's setup and its first get.
mkdir -p "$tmp/nosleep"; printf '#!/bin/sh\nexit 0\n' > "$tmp/nosleep/sleep"; chmod +x "$tmp/nosleep/sleep"
: > "$FAKE_ARGV"; out=$(PATH="$tmp/nosleep:$PATH" AI_SLOT_WAIT_MAX=60 AI_SLOT_WAIT_BASE=600 AI_SLOT_WAIT_CAP=600 FAKE_FULL_UNTIL=99999 run t/W-13 h13); rc=$?
next=$(sed -n 's/.*next try in \([0-9.]*\)s.*/\1/p' "$tmp/err")
if [ $rc -eq 75 ] && [ "$(gets)" = 1 ] && awk -v d="$next" 'BEGIN { exit !(d > 0 && d <= 60) }'; then ok "S13 the last sleep is clipped to the deadline"; else bad "S13 clipped sleep (rc=$rc gets=$(gets) next='$(echo $next | cut -c1-60)')"; fi
if grep -qF "treehouse said: $full_now" "$tmp/err"; then ok "S18 giving up repeats treehouse's answer"; else bad "S18 treehouse's answer (err: $(tail -3 "$tmp/err"))"; fi

for v in now old clone backend; do
  text=full_$v; : > "$FAKE_ARGV"; out=$(FAKE_FULL_TEXT="${!text}" FAKE_FULL_UNTIL=2 run "t/W-17-$v" h17); rc=$?
  if [ $rc -eq 0 ] && [ -d "$out" ] && [ "$(gets)" = 2 ] && grep -q 'waiting as #1 of 1' "$tmp/err" && [ "$(queued)" = 0 ]; then
    ok "S17 the $v full-pool text is queued and waited on"; else bad "S17 the $v full-pool text (rc=$rc gets=$(gets) err: $(cat "$tmp/err"))"; fi
done

# Seeding. Dummy values only.
printf '.env.*\n' > "$repo/.gitignore"; printf '.env.dev\n' > "$repo/.ai-slot-include"; : > "$repo/treehouse.toml"
G add .gitignore .ai-slot-include treehouse.toml; G commit -qm manifest; G push -q origin dev
printf 'X=1\n' > "$repo/.env.dev"; chmod 600 "$repo/.env.dev"
mode() { stat -f %Lp "$1" 2>/dev/null || stat -c %a "$1"; }
status_for() { # status_for <slot> <status> <lease_id> [holder]
  jq -n --arg p "$1" --arg s "$2" --arg l "$3" --arg h "${4:-h}" '[{path:$p,status:$s,lease_id:$l,lease_holder:$h}]' > "$tmp/status.json"; }
export FAKE_STATUS="$tmp/status.json"
seed() { (cd "$repo" && "$bin" --seed "$1" >"$tmp/out" 2>"$tmp/err"); }
quiet() { ! grep -q 'X=1' "$tmp/out" "$tmp/err"; }

: > "$FAKE_ARGV"; slot=$(run t/S-8 h8); rc=$?
if [ $rc -eq 0 ] && cmp -s "$repo/.env.dev" "$slot/.env.dev" && [ "$(mode "$slot/.env.dev")" = 600 ] && ! grep -q 'X=1' "$tmp/err" && ! grep -q '^status' "$FAKE_ARGV"; then
  ok "S8 a lease seeds the missing file, mode 600, without a status call"; else bad "S8 lease seeds (rc=$rc err: $(cat "$tmp/err"))"; fi
rm -f "$slot/.env.dev"; status_for "$slot" leased L1; seed "$slot"; rc=$?
if [ $rc -eq 0 ] && cmp -s "$repo/.env.dev" "$slot/.env.dev" && [ "$(mode "$slot/.env.dev")" = 600 ] && quiet && grep -q 'seeded 1: .env.dev' "$tmp/err" && [ ! -s "$tmp/out" ]; then
  ok "S8 --seed repairs a leased slot and prints names only"; else bad "S8 --seed (rc=$rc err: $(cat "$tmp/err"))"; fi

printf 'LOCAL=1\n' > "$slot/.env.dev"; seed "$slot"; rc=$?
if [ $rc -eq 0 ] && [ "$(cat "$slot/.env.dev")" = LOCAL=1 ]; then ok "S9 an existing file is not overwritten"; else bad "S9 no overwrite (rc=$rc)"; fi

refused() { # refused <label> <dir>: --seed exits 1 and writes no .env.dev there
  seed "$2"; local rc=$?
  if [ $rc -eq 1 ] && [ ! -e "$2/.env.dev" ] && quiet; then ok "$1"; else bad "$1 (rc=$rc err: $(cat "$tmp/err"))"; fi; }
mkdir -p "$tmp/plaindir"
status_for "$repo" leased L1; seed "$repo"; rc=$?
if [ $rc -eq 1 ] && grep -q 'main checkout' "$tmp/err"; then ok "S10 --seed refuses the main checkout"; else bad "S10 main checkout (rc=$rc err: $(cat "$tmp/err"))"; fi
status_for "$tmp/plaindir" leased L1; refused "S10 --seed refuses an unregistered directory" "$tmp/plaindir"

G worktree add -q --detach "$tmp/pool/99/x" origin/dev; hand=$tmp/pool/99/x
status_for "$slot" leased L1; refused "S11 a hand-made worktree inside the pool dir is refused" "$hand"
status_for "$hand" available ""; refused "S11 a slot that is not leased is refused" "$hand"
status_for "$hand" leased "" "quarantined: worktree seeding failed"; refused "S16 a quarantined slot (empty lease_id) is refused" "$hand"
rm -f "$tmp/status.json"; refused "S15 a failing treehouse status refuses" "$hand"
status_for "$hand" leased L2; seed "$hand"; rc=$?
if [ $rc -eq 0 ] && cmp -s "$repo/.env.dev" "$hand/.env.dev"; then ok "S11 a leased slot with a lease_id is seeded"; else bad "S11 leased slot (rc=$rc err: $(cat "$tmp/err"))"; fi

mkdir -p "$repo/cfg" "$tmp/outside"; printf 'X=1\n' > "$repo/cfg/.env.dev"
rm -f "$hand/.env.dev"; ln -s "$tmp/outside" "$hand/cfg"; seed "$hand"; rc=$?
if [ $rc -eq 1 ] && [ -z "$(ls -A "$tmp/outside")" ] && [ ! -e "$hand/.env.dev" ] && quiet; then ok "S12 a symlinked directory that leaves the slot is refused"; else bad "S12 symlink escape (rc=$rc err: $(cat "$tmp/err"))"; fi
rm -f "$hand/cfg"; ln -s "$tmp/outside/dangling" "$hand/.env.dev"; seed "$hand"; rc=$?
if [ $rc -eq 0 ] && [ -f "$hand/cfg/.env.dev" ] && [ ! -e "$tmp/outside/dangling" ]; then ok "S12 a dangling symlink is not written through"; else bad "S12 dangling symlink (rc=$rc err: $(cat "$tmp/err"))"; fi
rm -rf "$repo/cfg"

inc="--include-file $(cd "$repo" && pwd -P)/.ai-slot-include"
: > "$FAKE_ARGV"; out=$(FAKE_FULL_UNTIL=3 run t/S-14 h14); rc=$?
if [ $rc -eq 0 ] && [ "$(gets)" = 3 ] && [ "$(grep -cF -- "$inc" "$FAKE_ARGV")" = 3 ]; then ok "S14 every get passes the absolute --include-file"; else bad "S14 --include-file (rc=$rc argv: $(cat "$FAKE_ARGV"))"; fi
: > "$FAKE_ARGV"; printf '.env.old\n' > "$repo/.worktreeinclude"; printf 'X=1\n' > "$repo/.env.old"; mv "$repo/.ai-slot-include" "$tmp/manifest"
slot=$(run t/S-14b h14); rc=$?
if [ $rc -eq 0 ] && [ -f "$slot/.env.old" ] && [ ! -e "$slot/.env.dev" ] && ! grep -q -- '--include-file' "$FAKE_ARGV"; then ok "S14 without the manifest: no flag, and seeding reads .worktreeinclude"; else bad "S14 fallback (rc=$rc argv: $(cat "$FAKE_ARGV") err: $(cat "$tmp/err"))"; fi
mv "$tmp/manifest" "$repo/.ai-slot-include"; rm "$repo/.worktreeinclude" "$repo/.env.old"

# Without the pool, --seed needs no treehouse.
rm "$repo/treehouse.toml"; rm -f "$hand/.env.dev"; (cd "$repo" && TREEHOUSE=/nonexistent "$bin" --seed "$hand" >"$tmp/out" 2>"$tmp/err"); rc=$?
if [ $rc -eq 0 ] && cmp -s "$repo/.env.dev" "$hand/.env.dev"; then ok "--seed without a pool needs no treehouse"; else bad "--seed without a pool (rc=$rc err: $(cat "$tmp/err"))"; fi
# --return: ai-merge passes the lease ID, so a slot that changed hands in between stays leased.
export FAKE_ARGV="$tmp/argv-return"
run --return "$tmp/pool/a" L1 >/dev/null; run --return "$tmp/pool/b" >/dev/null
if [ "$(cat "$FAKE_ARGV")" = "return $tmp/pool/a --if-lease-id L1
return $tmp/pool/b" ]; then ok "--return passes a lease id on, and only when it is given"; else bad "--return arguments: $(tr '\n' ';' < "$FAKE_ARGV")"; fi

# main ahead of dev in ai-setup/: the note does not depend on the folder ai-slot is started in, and a count that
# cannot be read says so. The repository has no origin/main until here.
mkdir -p "$repo/projects/demo"
sub() { (cd "$repo/projects/demo" && "$bin" "$@" 2>"$tmp/err"); }
said() { tr '\n' ' ' < "$tmp/err"; }
slot=$(sub t/B-1 h); rc=$?
if [ $rc -eq 0 ] && [ -d "$slot" ] && grep -q '^ai-slot: cannot tell whether origin/dev lacks ai-setup commits' "$tmp/err"; then
  ok "a count git cannot make is noted, and the slot is still leased"; else bad "failed count (rc=$rc err: $(said))"; fi
G push -q origin dev:main; G fetch -q origin
slot=$(sub t/B-2 h); rc=$?
if [ $rc -eq 0 ] && ! grep -q 'ai-setup commit' "$tmp/err"; then ok "dev level with main: no note"; else bad "level with main (rc=$rc err: $(said))"; fi
G switch -q -c tooling dev; mkdir -p "$repo/ai-setup"; echo x > "$repo/ai-setup/f"; G add ai-setup; G commit -qm tooling
G push -q origin tooling:main; G switch -q dev
slot=$(sub t/B-3 h); rc=$?
if [ $rc -eq 0 ] && grep -q '^ai-slot: origin/dev lacks 1 ai-setup commit' "$tmp/err"; then
  ok "started in the project folder, it sees that dev lacks main's ai-setup commit"; else bad "lacking, from the project folder (rc=$rc err: $(said))"; fi

# A lease that fails is undone: the slot goes back, and the branch too when this very call made it.
export FAKE_ARGV="$tmp/argv-undo"
has() { G show-ref --verify --quiet "refs/heads/$1"; }
kept() { has "$1" && G reflog show "$1" -- | grep -q 'Created from'; }   # never removed: one that is put back has a new reflog
returned() { sed -n 's/^return //p' "$FAKE_ARGV"; }
# The reset fails: the base is gone from origin's refs, and the next call's fetch brings it back.
lost='git update-ref -d refs/remotes/origin/dev'
# failed <branch> [base]: one lease that must fail with exit 1 and print nothing; $slot is the path it was given.
failed() { : > "$FAKE_ARGV"; out=$(run "$1" holder ${2:+"$2"}); rc=$?; slot=$(ls -td "$tmp"/pool/wt.* | head -1); [ $rc -eq 1 ] && [ -z "$out" ]; }
for try in first second; do
  if FAKE_ON_GET=$lost failed t/U-1 && [ "$(returned)" = "$slot --if-lease-holder holder" ] && ! has t/U-1 && grep -q 'cannot reset t/U-1 to origin/dev' "$tmp/err"; then
    ok "U1 a failed reset gives the slot back and removes the branch it made ($try try)"; else bad "U1 $try try (rc=$rc out='$out' argv: $(cat "$FAKE_ARGV") err: $(said))"; fi
done
if FAKE_ON_GET=$lost FAKE_ON_RETURN='git -C "$2" switch -q --detach' FAKE_RETURN_FAIL=1 failed t/U-2 && has t/U-2 && grep -qF "$slot" "$tmp/err" && grep -q 't/U-2 is kept' "$tmp/err"; then
  ok "U2 a return that fails: the slot is named and the branch kept"; else bad "U2 failing return (rc=$rc argv: $(cat "$FAKE_ARGV") err: $(said))"; fi
if FAKE_ON_GET=$lost FAKE_ON_RETURN='git -C "$2" commit -q --allow-empty -m theirs' failed t/U-3 && has t/U-3 && [ "$(G log -1 --format=%s t/U-3)" = theirs ]; then
  ok "U3 a branch that somebody committed on meanwhile is kept"; else bad "U3 a new commit (rc=$rc err: $(said))"; fi
if FAKE_ON_GET=$lost FAKE_RETURN_STAYS=1 failed t/U-4 && kept t/U-4; then
  ok "U4 a branch that is checked out somewhere is kept"; else bad "U4 checked out (rc=$rc err: $(said))"; fi
# Seeding fails after the reset, for a branch of this call and for one that was there before.
mkdir -p "$repo/cfg"; printf 'X=1\n' > "$repo/cfg/.env.dev"; leads_out="ln -s '$tmp/outside' \"\$dir/cfg\""
if FAKE_ON_GET=$leads_out failed t/U-5 && [ "$(returned)" = "$slot --if-lease-holder holder" ] && ! has t/U-5 && grep -q 'refusing to seed' "$tmp/err"; then
  ok "U5 a failed seeding is undone the same way"; else bad "U5 seeding (rc=$rc argv: $(cat "$FAKE_ARGV") err: $(said))"; fi
G branch t/U-6 dev
if FAKE_ON_GET=$leads_out failed t/U-6 && [ "$(returned)" = "$slot --if-lease-holder holder" ] && has t/U-6; then
  ok "U6 a branch that was there before is never removed"; else bad "U6 an existing branch (rc=$rc argv: $(cat "$FAKE_ARGV") err: $(said))"; fi
G push -q origin dev:t/U-7
if FAKE_ON_GET=$leads_out failed t/U-7 && [ -n "$(returned)" ] && has t/U-7; then
  ok "U7 nor one that was on origin"; else bad "U7 a branch on origin (rc=$rc argv: $(cat "$FAKE_ARGV") err: $(said))"; fi
# Stopped while it copies the env files.
mkdir -p "$tmp/stop"; printf '#!/bin/sh\nkill -TERM $PPID\n' > "$tmp/stop/cp"; chmod +x "$tmp/stop/cp"
: > "$FAKE_ARGV"; out=$(PATH="$tmp/stop:$PATH" run t/U-8 holder); rc=$?
if [ $rc -eq 143 ] && [ -z "$out" ] && [ -n "$(returned)" ] && ! has t/U-8; then ok "U8 a stop between the lease and the path is undone"; else bad "U8 stopped (rc=$rc out='$out' argv: $(cat "$FAKE_ARGV") err: $(said))"; fi
rm -rf "$repo/cfg"
for answer in "$repo" "$repo/projects" "$tmp/plaindir"; do
  if FAKE_ANSWER=$answer failed t/U-9 && [ -z "$(returned)" ]; then ok "U9 never returned: ${answer#"$tmp/"}"; else bad "U9 ${answer#"$tmp/"} (rc=$rc out='$out' argv: $(cat "$FAKE_ARGV") err: $(said))"; fi
done
: > "$FAKE_ARGV"; out=$(run t/U-10 holder); rc=$?
if [ $rc -eq 0 ] && [ -d "$out" ] && [ -z "$(returned)" ] && has t/U-10; then ok "U10 a lease that works is not returned"; else bad "U10 (rc=$rc argv: $(cat "$FAKE_ARGV") err: $(said))"; fi
# No room for bash's temp files: a file size limit of one block, and a list of worktrees that is longer than that.
listed=$(G worktree list --porcelain | wc -c)
if (trap '' XFSZ; ulimit -S -f 1; FAKE_ON_GET=$lost FAKE_RETURN_STAYS=1 failed t/U-11) && [ "$listed" -gt 1024 ] && kept t/U-11 && grep -q 'cannot reset t/U-11 to origin/dev' "$tmp/err"; then
  ok "U11 a checked-out branch is kept when the list can't be written to a file"; else bad "U11 (listed=$listed argv: $(cat "$FAKE_ARGV") err: $(said))"; fi
# A git that runs $AT_GIT before, and $AFTER_GIT after, the one command that matches $ON_GIT.
mkdir -p "$tmp/git"; real=$(command -v git)
cat > "$tmp/git/git" <<EOS
#!/usr/bin/env bash
[[ "\$*" == \$ON_GIT ]] || exec "$real" "\$@"
PATH=\${PATH#*:}
eval "\${AT_GIT:-:}"
"$real" "\$@"; rc=\$?
eval "\${AFTER_GIT:-:}"
exit \$rc
EOS
chmod +x "$tmp/git/git"
with_git() { PATH="$tmp/git:$PATH" "$@"; }
# whole <slot> <branch>: the slot is on that branch, and the branch is there, at dev.
whole() { [ -d "$1" ] && [ "$(git -C "$1" symbolic-ref --short HEAD)" = "$2" ] && [ "$(git -C "$1" rev-parse -q --verify HEAD)" = "$(G rev-parse refs/heads/dev)" ] && has "$2"; }
second="unset FAKE_ON_GET; (cd '$repo' && '$bin' t/U-12 second > '$tmp/second' 2> '$tmp/second.err')"
if ON_GIT='*update-ref -d refs/heads/t/U-12*' AT_GIT=$second FAKE_ON_GET=$lost with_git failed t/U-12 && whole "$(cat "$tmp/second")" t/U-12 && grep -q 't/U-12 is in use and is kept' "$tmp/err"; then
  ok "U12 another call that checks the branch out just before it is removed keeps it"; else bad "U12 (second: '$(cat "$tmp/second" "$tmp/second.err")' err: $(said))"; fi
# The other half: this call read the branch, then the failed one removed it and saw no worktree on it.
G branch t/U-13 dev; : > "$FAKE_ARGV"
out=$(ON_GIT='*switch -q t/U-13' AFTER_GIT="git -C '$repo' update-ref -d refs/heads/t/U-13" with_git run t/U-13 holder); rc=$?
if [ $rc -eq 0 ] && whole "$out" t/U-13; then ok "U13 a branch removed during its checkout is put back"; else bad "U13 (rc=$rc out='$out' err: $(said))"; fi
if ON_GIT='*worktree list*' AFTER_GIT='rc=1' FAKE_ON_GET=$lost with_git failed t/U-14 && kept t/U-14; then
  ok "U14 a branch is kept when git can't list the worktrees"; else bad "U14 (rc=$rc err: $(said))"; fi

# A project without a remote (_ai-lib.sh, ai_tips): the local base, no fetch, no word about origin.
had=$repo; repo=$tmp/local; git init -q "$repo"; G symbolic-ref HEAD refs/heads/dev; G config user.email t@t; G config user.name t
mkdir -p "$repo/.ai-setup"; echo '{"remote":"none"}' > "$repo/.ai-setup/config.json"; G add -A; G commit -qm base
tip() { G rev-parse "$1"; }
out=$(run t/L-1 holder); rc=$?
if [ $rc -eq 0 ] && [ "$(git -C "$out" branch --show-current)" = t/L-1 ] && [ "$(tip t/L-1)" = "$(tip refs/heads/dev)" ] && [ ! -s "$tmp/err" ]; then
  ok "L1 without a remote a new branch starts at local dev, and nothing is said"; else bad "L1 (rc=$rc out='$out' err: $(said))"; fi
git -C "$out" commit -q --allow-empty -m work; git -C "$out" switch -q --detach
next=$(run t/L-1 holder); rc=$?
if [ $rc -eq 0 ] && [ "$(git -C "$next" branch --show-current)" = t/L-1 ] && [ "$(git -C "$next" log -1 --format=%s)" = work ]; then
  ok "L2 a branch with a commit is leased as it is"; else bad "L2 (rc=$rc err: $(said))"; fi
third=$(run t/L-1 holder); rc=$?
if [ $rc -eq 0 ] && [ -z "$(git -C "$third" branch --show-current)" ] && [ "$(git -C "$third" log -1 --format=%s)" = work ] && grep -q 'on no branch' "$tmp/err" && ! grep -qi 'push' "$tmp/err"; then
  ok "L3 checked out elsewhere: detached, and it says that commits there are on no branch"; else bad "L3 (rc=$rc err: $(said))"; fi
out=$(run t/L-4 holder t/L-1); rc=$?
if [ $rc -eq 0 ] && [ "$(tip t/L-4)" = "$(tip t/L-1)" ]; then ok "L4 another base"; else bad "L4 (rc=$rc err: $(said))"; fi
if FAKE_ON_GET='git update-ref -d refs/heads/dev' failed t/L-5 && [ -n "$(returned)" ] && ! has t/L-5 && grep -q 'cannot reset t/L-5 to refs/heads/dev' "$tmp/err"; then
  ok "L5 a failed lease is undone here too"; else bad "L5 (rc=$rc argv: $(cat "$FAKE_ARGV") err: $(said))"; fi
# The same project once it has had a remote: today's base, and the reason.
G branch -f dev t/L-1; echo '{}' > "$repo/.ai-setup/config.json"; G switch -q dev; G commit -qam "no key"
if failed t/L-6 && [ -n "$(returned)" ] && ! has t/L-6 && grep -q 'cannot reset t/L-6 to origin/dev' "$tmp/err" && grep -q 'without "remote": "none"' "$tmp/err"; then
  ok "L6 a version without the key: origin/dev as before, and why"; else bad "L6 (rc=$rc argv: $(cat "$FAKE_ARGV") err: $(said))"; fi
repo=$had
exit $fail
