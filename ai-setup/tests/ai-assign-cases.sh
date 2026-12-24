#!/usr/bin/env bash
# ai-assign: what counts against maxBuilders, and what a refusal says. Temp repos and a fake treehouse only.
set -euo pipefail
here="$(cd "$(dirname "$0")/../bin" && pwd)"
bin="$here/ai-assign"
tmp=$(cd "$(mktemp -d)" && pwd -P); trap 'rm -rf "$tmp"' EXIT
fail=0
# A variable from the caller's session must never point a case at real tickets.
unset AI_SETUP_TICKETS AI_SETUP_PROJECT GIT_DIR GIT_COMMON_DIR GIT_WORK_TREE BASH_ENV ENV
ok() { echo "ok   $1"; }
no() { echo "FAIL $1"; fail=1; }

# Pool cases run a copy of the scripts with the one treehouse path pointed at a fake; no real lease is ever read.
mkdir "$tmp/tool"; cp "$here/ai-assign" "$here/_ai-lib.sh" "$tmp/tool/"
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
  printf -- '---\nstatus: %s\nassignee: b-%s\n---\n' "$2" "$1" > "$f"
  [ -z "${3:-}" ] || printf -- '- %s · orchestrator · ready → in-progress. Assigned to b-%s.\n' "$(ago "$3")" "$1" >> "$f"
}
fresh() { # fresh <maxBuilders> [pool]: a new one-project repo holding the ready ticket T-1
  r=$(mktemp -d "$tmp/repo.XXXXXX"); git init -q "$r"; mkdir -p "$r/.ai-setup/tickets"
  echo "{\"maxBuilders\":$1}" > "$r/.ai-setup/config.json"; t T-1 ready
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
# sprint mode: ai-assign asks ai-sprint for the cap. Node gets the host stub from a wrapper first in PATH.
cp "$here/ai-sprint" "$tmp/tool/" 2>/dev/null || true
mkdir "$tmp/node"
realnode=$(command -v node); echo '{}' > "$tmp/node/fake.json"
printf '#!/bin/sh\necho "$2" >> "%s"\n/usr/bin/env > "%s"\nSPRINT_FAKE="%s" exec "%s" --require "%s" "$@"\n' "$tmp/node/calls" \
  "$tmp/node/env" "$tmp/node/fake.json" "$realnode" "$(cd "$(dirname "$0")" && pwd)/sprint-host-stub.cjs" > "$tmp/node/node"
chmod +x "$tmp/node/node"
export PATH="$tmp/node:$PATH"
arm() { # arm <builders> <normal> [endedAt as JSON]: a fake origin/dev and an armed state file in the case repo
  local sha; sha=$(git -C "$r" -c user.name=t -c user.email=t@example.test commit-tree "$(git -C "$r" mktree </dev/null)" -m dev)
  git -C "$r" update-ref refs/remotes/origin/dev "$sha"; mkdir -p "$r/.ai-setup/.state"
  printf '{"builders":%s,"normal":%s,"armedAt":"2026-01-01T00:00:00Z","until":"2999-01-01T00:00:00Z","devSha":"%s","redSince":null,"endedAt":%s,"tripped":null}\n' \
    "$1" "$2" "$sha" "${3:-null}" > "$r/.ai-setup/.state/sprint.json"
}
touches() { sed -i.bak "s#^status: .*#&\ntouches: $2#" "$r/.ai-setup/tickets/$1-x.md"; rm -f "$r/.ai-setup/tickets/$1-x.md.bak"; }

fresh 1; touches T-1 src/a; t T-9 in-progress 1; run "$bin" T-1 b1
refused "sprint: with no state file the cap is maxBuilders" 'T-9'
if [ -e "$tmp/node/calls" ]; then no "sprint: with no state file ai-sprint is not run"; else ok "sprint: with no state file ai-sprint is not run"; fi
fresh 1; touches T-1 src/a; t T-9 in-progress 1; touches T-9 src/b; arm 8 1; run "$bin" T-1 b1
assigned "sprint: an armed state raises the cap"
fresh 1; touches T-1 src/a; t T-9 in-progress 1; touches T-9 src/a/x.ts; arm 8 1; run "$bin" T-1 b1
refused "sprint: overlapping touches refuse a ready ticket" 'overlaps T-9'
fresh 1; touches T-1 src/a; for i in 1 2 3 4 5 6 7; do t "Q-$i" in-review; done; arm 8 1; run "$bin" T-1 b1
refused "sprint: a review backlog refuses a ready ticket" '7 unreviewed'
fresh 1; t T-1 changes-requested; touches T-1 src/a; t T-9 in-progress 1; touches T-9 src/a; for i in 1 2 3 4 5 6 7; do t "Q-$i" in-review; done
arm 8 1; run "$bin" T-1 b1
assigned "sprint: a changes-requested ticket skips both refusals"
fresh 10; touches T-1 src/a; t T-9 in-progress 1; arm 8 1 '"2026-01-02T00:00:00Z"'; run "$bin" T-1 b1
refused "sprint: after off the cap is the stored normal one, whatever maxBuilders says" 'cap 1'
fresh 10; mkdir -p "$r/.ai-setup/.state"; echo nope > "$r/.ai-setup/.state/sprint.json"; run "$bin" T-1 b1
refused "sprint: an unreadable state assigns nothing" 'cannot read'
fresh 1; touches T-1 src/a; t T-9 in-progress 1; arm 8 1 '"2026-01-02T00:00:00Z"'
echo 'process.stdout.write("99\n"); process.exit(0)' > "$tmp/node/x.js"
NODE_OPTIONS="--require $tmp/node/x.js" run "$bin" T-1 b1
refused "sprint: NODE_OPTIONS cannot fake the cap" 'T-9'
fresh 1; arm 8 1; printf '#!/bin/sh\nexit 0\n' > "$tmp/node/silent"; cp "$tmp/node/node" "$tmp/node/real"; cp "$tmp/node/silent" "$tmp/node/node"; chmod +x "$tmp/node/node"; run "$bin" T-1 b1
refused "sprint: no number from ai-sprint assigns nothing" 'no builder cap'
cp "$tmp/node/real" "$tmp/node/node"
some() { mv "$r/.ai-setup/tickets/T-1-x.md" "$r/.ai-setup/tickets/T-1-some-x.md"; } # asked as T-1-some: a prefix of the file, not an ID
unknown() { # unknown <name> <ID asked> <file that must stay ready>
  if [ "$rc" != 0 ] && grep -qx 'status: ready' "$r/.ai-setup/tickets/$3" && says "no ticket $2 "; then ok "$1"; else no "$1 (rc $rc: $out)"; fi
}
fresh 1; touches T-1 src/a; some; t T-9 in-progress 1; touches T-9 src/a; arm 8 1; run "$bin" T-1-some b1
unknown "sprint: a prefix of a ticket's file name is not its ID" T-1-some T-1-some-x.md
fresh 5; some; run "$bin" T-1-some b1
unknown "a prefix of a ticket's file name is not its ID, with no sprint too" T-1-some T-1-some-x.md
fresh 5; t T-10 ready; rm "$r/.ai-setup/tickets/T-1-x.md"; run "$bin" T-1 b1
unknown "T-1 does not resolve to T-10" T-1 T-10-x.md
fresh 10; t T-9 in-progress 1; arm 8 1; echo '{"builders":8,"normal":1,"armedAt":"2026-01-01T00:00:00Z","until":"2999-01-01T00:00:00Z","devSha":"'"$(git -C "$r" rev-parse origin/dev)"'"}' > "$r/.ai-setup/.state/sprint.json"
run "$bin" T-1 b1
refused "sprint: a state without endedAt and tripped gives the normal cap" 'cap 1'
fresh 10; mkdir -p "$r/.ai-setup/.state/sprint.json"; run "$bin" T-1 b1
refused "sprint: a directory in place of the state file assigns nothing" 'cannot read'

# The dev URL lags: a fake dev server serves the old commit, and a fake proxy would answer with the tip.
serve='const s=require("http").createServer((q,r)=>r.end(JSON.stringify({version:process.argv[1]})));
s.on("connect",(q,c)=>{c.write("HTTP/1.1 200 OK\r\n\r\n");s.emit("connection",c)});s.listen(0,"127.0.0.1",()=>console.log(s.address().port))'
port_of() { local i; for i in $(seq 100); do [ ! -s "$1" ] || { cat "$1"; return 0; }; sleep 0.1; done; return 1; }
fresh 1; touches T-1 src/a; t T-9 in-progress 1; arm 8 1
old=$(git -C "$r" rev-parse origin/dev)
new=$(GIT_COMMITTER_DATE="@$(($(date +%s) - 3600)) +0000" git -C "$r" -c user.name=t -c user.email=t@example.test commit-tree "$(git -C "$r" mktree </dev/null)" -p "$old" -m next)
git -C "$r" update-ref refs/remotes/origin/dev "$new"
"$realnode" -e "$serve" "$old" > "$tmp/dev.port" & pids=$!
"$realnode" -e "$serve" "$new" > "$tmp/proxy.port" & pids="$pids $!"
trap 'kill $pids 2>/dev/null; rm -rf "$tmp"' EXIT
dev=$(port_of "$tmp/dev.port"); proxy=$(port_of "$tmp/proxy.port")
echo "{\"maxBuilders\":1,\"devHealthUrl\":\"http://127.0.0.1:$dev/health\"}" > "$r/.ai-setup/config.json"
echo '{"realFetch":true}' > "$tmp/node/fake.json"
run "$bin" T-1 b1
refused "sprint: a lagging dev URL gives the normal cap" 'dev URL'
NODE_USE_ENV_PROXY=1 HTTP_PROXY="http://127.0.0.1:$proxy" http_proxy="http://127.0.0.1:$proxy" NO_PROXY= no_proxy= run "$bin" T-1 b1
refused "sprint: proxy variables cannot answer for the dev URL" 'dev URL'
AI_SETUP_NTFY_TOPIC=t1 AI_SETUP_TICKETS="$tmp/decoy" NODE_EXTRA_CA_CERTS=/x run "$bin" T-1 b1
if grep -qx 'AI_SETUP_NTFY_TOPIC=t1' "$tmp/node/env" && ! grep -Eq '^(AI_SETUP_TICKETS|NODE_|GIT_|HTTP_PROXY|http_proxy)' "$tmp/node/env"; then
  ok "sprint: ai-sprint starts with PATH, HOME and the notification topic only"
else no "sprint: ai-sprint starts with PATH, HOME and the notification topic only ($(cut -d= -f1 "$tmp/node/env" | tr '\n' ' '))"; fi
echo '{}' > "$tmp/node/fake.json"

fresh 1 pool; touches T-1 src/a; t T-9 in-review; touches T-9 src/a; leases "$(lease t/T-9-x builder-t9)"; arm 8 1; run "$pooled" T-1 b1
assigned "sprint: the pool count uses the sprint cap, and an in-review ticket does not overlap"

if [ "$(sort -u "$tmp/tool/calls" 2>/dev/null)" = "status --json" ]; then ok "only reads leases, never returns one"; else no "only reads leases, never returns one"; fi
exit $fail
