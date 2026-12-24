#!/usr/bin/env bash
# ai-assign: what counts against maxBuilders, and what a refusal says. Temp repos and a fake treehouse only.
set -euo pipefail
here="$(cd "$(dirname "$0")/../bin" && pwd)"
bin="$here/ai-assign"
tmp=$(cd "$(mktemp -d)" && pwd -P); trap 'rm -rf "$tmp"' EXIT
fail=0
# A variable from the caller's session must never point a case at real tickets.
unset AI_SETUP_TICKETS AI_SETUP_PROJECT GIT_DIR GIT_COMMON_DIR GIT_WORK_TREE BASH_ENV ENV
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
ok() { echo "ok   $1"; }
no() { echo "FAIL $1"; fail=1; }

# Pool cases run a copy of the scripts with the one treehouse path pointed at a fake; no real lease is ever read.
mkdir "$tmp/tool"; cp "$here/ai-assign" "$here/ai-risk" "$here/_ai-lib.sh" "$tmp/tool/"
sed -i.bak "s#\"\$home/.local/bin/treehouse\"#\"$tmp/tool/treehouse\"#" "$tmp/tool/ai-assign"
if grep -q 'local/bin/treehouse' "$tmp/tool/ai-assign"; then echo "FAIL the copy still names the real treehouse"; exit 1; fi
pooled="$tmp/tool/ai-assign"
cat > "$tmp/tool/treehouse" <<'FAKE'
#!/bin/sh
echo "$*" >> "$(dirname "$0")/calls"
[ -z "${TREEHOUSE_ROOT:-}${TREEHOUSE_DIR:-}" ] || { echo '[]'; exit 0; }
[ "$*" = "status --json" ] && cat leases.json
FAKE
chmod +x "$tmp/tool/treehouse"

r="" rc=0 out=""
ago() { jq -rn --argjson m "$1" 'now - $m * 60 | strftime("%Y-%m-%d %H:%M")'; }
t() { # t <ID> <status> [assigned N minutes ago]
  local f="$r/.ai-setup/tickets/$1-x.md"
  printf -- '---\nstatus: %s\nassignee: b-%s\ntouches: src/a.ts\n---\n' "$2" "$1" > "$f"
  [ -z "${3:-}" ] || printf -- '- %s · orchestrator · ready → in-progress. Assigned to b-%s.\n' "$(ago "$3")" "$1" >> "$f"
}
LIST='["db/","drizzle/","src/server/auth","src/server/sessions.ts"]'
fresh() { # fresh <maxBuilders> [pool]: a new one-project repo holding the ready ticket T-1
  r=$(mktemp -d "$tmp/repo.XXXXXX"); git init -q "$r"; mkdir -p "$r/.ai-setup/tickets"
  echo "{\"maxBuilders\":$1,\"riskPaths\":$LIST}" > "$r/.ai-setup/config.json"; t T-1 ready
  # ai-risk reads the list from origin/dev.
  git -C "$r" add .ai-setup/config.json; git -C "$r" commit -qm list; git -C "$r" update-ref refs/remotes/origin/dev HEAD
  [ -z "${2:-}" ] || { : > "$r/treehouse.toml"; echo '[]' > "$r/leases.json"; }
}
lease() { # lease <branch> <holder> [slot path] [lease_id] [status]
  jq -cn --arg b "$1" --arg h "$2" --arg p "${3:-/nonexistent}" --arg l "${4-abc}" --arg s "${5:-leased}" \
    '{status: $s, lease_id: $l, lease_holder: $h, branch: $b, path: $p}'
}
leases() { printf '%s\n' "$@" | jq -cs . > "$r/leases.json"; }
run() { local b="$1"; shift; rc=0; out=$(cd "$r" && "$b" "$@" 2>&1) || rc=$?; }
says() { local re; for re in "$@"; do grep -Eq -- "$re" <<<"$out" || return 1; done; }
status_of() { sed -n 's/^status: *//p' "$r/.ai-setup/tickets/$1-x.md" | head -1; }
refused() { local n="$1"; shift; if [ "$rc" != 0 ] && [ "$(status_of T-1)" != in-progress ] && says "$@"; then ok "$n"; else no "$n (rc $rc: $out)"; fi; }
assigned() { local n="$1"; shift; if [ "$rc" = 0 ] && [ "$(status_of T-1)" = in-progress ] && says "$@"; then ok "$n"; else no "$n (rc $rc: $out)"; fi; }

# no worktree pool
fresh 1; printf -- '---\nstatus: ready\nrisk: high\nassignee:\n---\n' > "$r/.ai-setup/tickets/T-3-x.md"
run "$bin" T-3 b3
if [ "$rc" != 0 ] && says 'without an approved plan'; then ok "refuses risk high without an approved plan"; else no "refuses risk high without an approved plan"; fi
printf -- '- 2026-12-06 · reviewer · PLAN APPROVED\n' >> "$r/.ai-setup/tickets/T-3-x.md"
run "$bin" T-3 b3
if [ "$rc" = 0 ] && [ "$(status_of T-3)" = in-progress ]; then ok "assigns risk high with an approved plan"; else no "assigns risk high with an approved plan ($out)"; fi
fresh 1; run "$bin" T-1 b1; assigned "assigns with zero in-progress"
fresh 1; t T-9 in-progress 90; run "$bin" T-1 b1
refused "no pool: every in-progress ticket counts, listed with assignee and idle unknown" 'T-9 +b-T-9 +in-progress +idle unknown'
if says 'lease'; then no "no pool: the refusal does not mention leases"; else ok "no pool: the refusal does not mention leases"; fi

# the environment decides nothing
mkdir "$tmp/decoy"; git init -q "$tmp/other"; printf -- '---\nstatus: ready\nassignee:\n---\n' > "$tmp/decoy/T-1-x.md"
fresh 1; t T-9 in-progress 1; AI_SETUP_TICKETS="$tmp/decoy" run "$bin" T-1 b1
refused "AI_SETUP_TICKETS does not move the tickets" 'T-9'
fresh 1; t T-9 in-progress 1; GIT_DIR="$tmp/other/.git" GIT_WORK_TREE="$tmp/other" run "$bin" T-1 b1
refused "GIT_DIR and GIT_WORK_TREE do not move the project" 'T-9'
fresh 1; t T-9 in-progress 1; echo 'jq() { echo 99; }' > "$tmp/bashenv"; BASH_ENV="$tmp/bashenv" run "$bin" T-1 b1
refused "BASH_ENV cannot fake jq" 'T-9'

# worktree pool: leases
for s in in-progress in-review changes-requested blocked ready; do
  fresh 1 pool; t T-9 "$s"; leases "$(lease t/T-9-x builder-t9)"; run "$pooled" T-1 b1
  refused "a lease on a $s ticket counts" "T-9 +builder-t9 +$s"
done
for s in testing verified 'done'; do
  fresh 1 pool; t T-9 "$s"; leases "$(lease t/T-9-x builder-t9)"; run "$pooled" T-1 b1
  assigned "a lease on a $s ticket does not count"
done
fresh 1 pool; t T-9 ready
leases "$(lease t/T-9-x reviewer-t9)" "$(lease t/T-9-x builder-t9 /nonexistent '')" "$(lease t/T-9-x builder-t9 /nonexistent abc available)"
run "$pooled" T-1 b1; assigned "reviewer, quarantined and available slots do not count"
fresh 2 pool; t T-9 in-review; leases "$(lease t/T-9-x builder-t9)" "$(lease t/T-9-y builder-t9b)"; run "$pooled" T-1 b1
assigned "two leases on one ticket count once"
fresh 1 pool; t CLK-136 verified; t CLK-136b ready; leases "$(lease t/CLK-136b-x builder-clk9)"; run "$pooled" T-1 b1
refused "the ID keeps its letter suffix (CLK-136b, not CLK-136)" 'CLK-136b +builder-clk9 +ready'
fresh 1 pool; t CLK-251 in-review; leases "$(lease '' builder-clk251)"; run "$pooled" T-1 b1
refused "no branch: the ID comes from the holder" 'CLK-251 +builder-clk251 +in-review'
fresh 1 pool; t CLK-251 verified; leases "$(lease '' builder-clk251)"; run "$pooled" T-1 b1
assigned "no branch: the holder's ticket status applies"
fresh 1 pool; leases "$(lease '' builder-prflow)"; run "$pooled" T-1 b1
refused "a lease with no ticket ID still counts" 'builder-prflow +builder-prflow +no ticket'
fresh 1 pool; t T-1 changes-requested; leases "$(lease t/T-1-x builder-t1)"; run "$pooled" T-1 b1
assigned "the ticket being assigned does not count against itself"
fresh 1 pool; t T-9 ready; leases "$(lease t/T-9-x builder-t9)"; TREEHOUSE_ROOT="$tmp/decoy" TREEHOUSE_DIR="$tmp/decoy" run "$pooled" T-1 b1
refused "TREEHOUSE_ROOT and TREEHOUSE_DIR do not hide leases" 'T-9'

# worktree pool: fresh assignments
fresh 1 pool; t T-9 in-progress 10; run "$pooled" T-1 b1
refused "assigned 10 minutes ago without a lease counts" 'T-9 +b-T-9 +in-progress +idle unknown'
fresh 1 pool; t T-9 in-progress 31; run "$pooled" T-1 b1
assigned "a paused ticket does not count and is named" 'not counted.*T-9'

# worktree pool: unreadable lease list
for bad in 'nope' '' '{}'; do
  fresh 1 pool; printf '%s' "$bad" > "$r/leases.json"; run "$pooled" T-1 b1
  refused "unreadable lease list '$bad' refuses" 'cannot read the worktree leases'
done
fresh 1 pool; rm "$r/leases.json"; run "$pooled" T-1 b1
refused "treehouse failing refuses" 'cannot read the worktree leases'
if bash -c '. "$1"; ai_leased_ids nope' _ "$here/_ai-lib.sh" >/dev/null 2>&1; then no "ai_leased_ids fails on invalid JSON"
elif bash -c '. "$1"; declare -F ai_leased_ids' _ "$here/_ai-lib.sh" >/dev/null; then ok "ai_leased_ids fails on invalid JSON"
else no "ai_leased_ids fails on invalid JSON (no such function)"; fi

# refusal list: time since the slot's last git activity
slot() { # slot <dir> <reflog seconds ago> <index minutes ago>
  git init -q "$1"
  GIT_COMMITTER_DATE="@$(($(date +%s) - $2)) +0000" git -C "$1" -c user.name=t -c user.email=t@example.test commit -q --allow-empty -m x
  git -C "$1" read-tree HEAD
  TZ=UTC touch -t "$(jq -rn --argjson m "$3" 'now - $m * 60 | strftime("%Y%m%d%H%M")')" "$1/.git/index"
}
slot "$tmp/slot-a" 10800 300; slot "$tmp/slot-b" 36000 120
fresh 1 pool; t T-8 blocked; t T-9 in-review
leases "$(lease t/T-8-x builder-t8 "$tmp/slot-a")" "$(lease t/T-9-x builder-t9 "$tmp/slot-b")"; run "$pooled" T-1 b1
refused "lists each builder with status and idle time, newest of reflog and index" \
  'T-8 +builder-t8 +blocked +idle 3h0[0-2]m' 'T-9 +builder-t9 +in-review +idle 2h0[0-2]m'
fresh 1 pool; t T-9 ready; mkdir "$tmp/plain"; leases "$(lease t/T-9-x builder-t9 "$tmp/plain")" "$(lease t/T-9-y builder-t9b '')"; run "$pooled" T-1 b1
refused "an unreadable slot shows idle unknown" 'T-9 +builder-t9 +ready +idle unknown' 'T-9 +builder-t9b +ready +idle unknown'
if [ "$(sort -u "$tmp/tool/calls" 2>/dev/null)" = "status --json" ]; then ok "only reads leases, never returns one"; else no "only reads leases, never returns one"; fi

# touches: too vague to grade is refused, naming the item; the grade comes from ai-risk
touches() { fresh 1; printf -- '---\nstatus: ready\nassignee:\ntouches: %s\n---\n' "$1" > "$r/.ai-setup/tickets/T-1-x.md"; run "$bin" T-1 b1; }
vague() { touches "$1"; refused "vague touches: '$1' is refused" "${2:-$1}" 'Name the files in touches'; }
vague 'src/server'
vague 'src/server/'
vague 'src/server/sessions'
vague 'docs/a.md, src/server/*' 'src/server/\*'
vague 'src/{a,b}.ts' 'src/\{a'
vague '"src/a.ts"'
vague "'src/a.ts'"
vague '`src/a.ts`'
vague './src/server'
vague 'projects/hourglass/src/server'
vague './projects/hourglass/src'
vague 'projects/hourglass'
vague ''                               'touches: is empty'
touches 'src/server/tags.ts, docs/';   assigned "files and a folder that holds nothing risky are assigned"
touches './projects/x/src/server/tags.ts (new)'; assigned "a prefixed file with a note is assigned"
touches 'src/server/sessions.ts';      refused "a listed file needs a plan, and the reason names it" 'without an approved plan' 'src/server/sessions\.ts matches'
touches 'drizzle';                     refused "drizzle needs a plan for the entry drizzle/" 'without an approved plan'
fresh 1; printf -- '---\nstatus: ready\nassignee:\ntouches: src/server\n---\n- 2026-12-06 · reviewer · PLAN APPROVED\n' > "$r/.ai-setup/tickets/T-1-x.md"
run "$bin" T-1 b1; assigned "an approved plan is enough, however vague touches: is"

# ai-risk that cannot answer is not "normal"
mkdir "$tmp/stub"; cp "$here/ai-assign" "$here/_ai-lib.sh" "$tmp/stub/"
stub() { printf '#!/bin/sh\n%s\n' "$1" > "$tmp/stub/ai-risk"; chmod +x "$tmp/stub/ai-risk"; }
for body in 'exit 0' 'exit 1' 'echo maybe'; do
  stub "$body"; fresh 1; run "$tmp/stub/ai-assign" T-1 b1; refused "ai-risk '$body' refuses" 'ai-risk gave no verdict'
done
rm "$tmp/stub/ai-risk"; fresh 1; run "$tmp/stub/ai-assign" T-1 b1; refused "no ai-risk at all refuses" 'ai-risk gave no verdict'

# the list on dev is fetched before grading, from the tickets' repository wherever ai-assign is started
remote() { # a fresh repo with a real origin, then a newer list pushed to dev from elsewhere
  fresh 1; git init -q --bare "$r.git"; git -C "$r" remote add origin "$r.git"; git -C "$r" push -q origin HEAD:dev
  git clone -q -b dev "$r.git" "$r.other"
  echo '{"maxBuilders":1,"riskPaths":["src/a.ts"]}' > "$r.other/.ai-setup/config.json"
  git -C "$r.other" commit -qam later; git -C "$r.other" push -q origin dev; }
remote; run "$bin" T-1 b1; refused "dev is fetched first, so a new entry counts" 'without an approved plan'
if says 'cannot fetch dev'; then no "a fetch that works says nothing"; else ok "a fetch that works says nothing"; fi
remote; git -C "$r" remote set-url origin "$tmp/missing.git"; run "$bin" T-1 b1
assigned "offline: says so and grades with the last fetch" 'cannot fetch dev.*last fetched'
remote; mkdir -p "$tmp/slow"; cp "$here/ai-assign" "$here/ai-risk" "$here/_ai-lib.sh" "$tmp/slow/"
sed -i.bak 's/^  local p w secs=6$/  local p w secs=1/' "$tmp/slow/_ai-lib.sh"
grep -qx '  local p w secs=1' "$tmp/slow/_ai-lib.sh" || no "the time limit to shorten is no longer in _ai-lib.sh"
printf '#!/bin/sh\nfor a in "$@"; do [ "$a" != fetch ] || exec sleep 20; done\nexec %s "$@"\n' "$(command -v git)" > "$tmp/slow/git"; chmod +x "$tmp/slow/git"
start=$SECONDS; PATH="$tmp/slow:$PATH" AI_GATE_FETCH_SECS=30 run "$tmp/slow/ai-assign" T-1 b1
assigned "a fetch that hangs is cut off, and it still grades" 'cannot fetch dev'
if [ $((SECONDS - start)) -lt 10 ]; then ok "cut off after $((SECONDS - start))s"; else no "the hanging fetch took $((SECONDS - start))s"; fi

# the machine-local builder cap
cap() { fresh 1; t T-9 in-progress 1; mkdir -p "$r/.ai-setup/.state"; printf '%s' "$1" > "$r/.ai-setup/.state/max-builders"; run "$bin" T-1 b1; }
cap $'2\n'; assigned ".state/max-builders 2 overrides a committed 1"
fresh 1; t T-9 in-progress 1; run "$bin" T-1 b1; refused "no .state/max-builders: the committed number" 'maxBuilders 1'
for bad in abc 0 '' '2 3' $'2\n3' -1; do
  cap "$bad"; refused ".state/max-builders '${bad//$'\n'/ }' refuses and names the file" '\.state/max-builders'
done
exit $fail
