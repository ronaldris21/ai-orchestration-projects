#!/usr/bin/env bash
# ai-slot: refuses remote-looking branch arguments (origin/x, remotes/x, refs/x, any remote-tracking ref)
# and still leases for bare names, waits on a full pool (exit 75), and seeds the slot's secret files.
# Throwaway repo plus a fake treehouse, so no real pool slot is used.
set -uo pipefail
bin="$(cd "$(dirname "$0")/../bin" && pwd)/ai-slot"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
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
[ "$1" = get ] || exit 1
if [ -n "${FAKE_FAIL:-}" ]; then echo "$FAKE_FAIL" >&2; exit 1; fi
if [ -n "${FAKE_FULL_UNTIL:-}" ] && [ "$(grep -c '^get' "$FAKE_ARGV")" -lt "$FAKE_FULL_UNTIL" ]; then
  echo "$FAKE_FULL_TEXT" >&2; exit 1
fi
base=dev branch=""
while [ $# -gt 0 ]; do case $1 in --base) base=$2; shift ;; -b) branch=$2; shift ;; esac; shift; done
dir=$(mktemp -d "$FAKE_POOL/wt.XXXXXX")
if [ -n "$branch" ]; then git worktree add -q -b "$branch" "$dir" "origin/$base"; else git worktree add -q --detach "$dir" origin/dev; fi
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
exit $fail
