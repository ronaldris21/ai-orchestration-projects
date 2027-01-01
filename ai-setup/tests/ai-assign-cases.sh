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
mkdir "$tmp/tool"; cp "$here/ai-assign" "$here/ai-risk" "$here/_ai-lib.sh" "$here/_ai-ui.sh" "$tmp/tool/"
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
# sprint mode: ai-assign asks ai-sprint for the cap. Node gets the host stub from a wrapper first in PATH.
cp "$here/ai-sprint" "$tmp/tool/" 2>/dev/null || true
mkdir "$tmp/node"
realnode=$(command -v node); echo '{}' > "$tmp/node/fake.json"
printf '#!/bin/sh\necho "$2" >> "%s"\n/usr/bin/env > "%s"\nSPRINT_FAKE="%s" exec "%s" --require "%s" "$@"\n' "$tmp/node/calls" \
  "$tmp/node/env" "$tmp/node/fake.json" "$realnode" "$(cd "$(dirname "$0")" && pwd)/sprint-host-stub.cjs" > "$tmp/node/node"
chmod +x "$tmp/node/node"
export PATH="$tmp/node:$PATH"
arm() { # arm <builders> <normal> [endedAt as JSON]: a fake origin/dev and an armed state file in the case repo
  local sha; sha=$(git -C "$r" -c user.name=t -c user.email=t@example.test commit-tree "$(git -C "$r" rev-parse 'HEAD^{tree}')" -m dev)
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
refused "sprint: after off the cap is the stored normal one, whatever maxBuilders says" 'maxBuilders 1'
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
refused "sprint: a state without endedAt and tripped gives the normal cap" 'maxBuilders 1'
fresh 10; mkdir -p "$r/.ai-setup/.state/sprint.json"; run "$bin" T-1 b1
refused "sprint: a directory in place of the state file assigns nothing" 'cannot read'

# The dev URL lags: a fake dev server serves the old commit, and a fake proxy would answer with the tip.
serve='const s=require("http").createServer((q,r)=>r.end(JSON.stringify({version:process.argv[1]})));
s.on("connect",(q,c)=>{c.write("HTTP/1.1 200 OK\r\n\r\n");s.emit("connection",c)});s.listen(0,"127.0.0.1",()=>console.log(s.address().port))'
port_of() { local i; for i in $(seq 100); do [ ! -s "$1" ] || { cat "$1"; return 0; }; sleep 0.1; done; return 1; }
fresh 1; touches T-1 src/a; t T-9 in-progress 1; arm 8 1
old=$(git -C "$r" rev-parse origin/dev)
new=$(GIT_COMMITTER_DATE="@$(($(date +%s) - 3600)) +0000" git -C "$r" -c user.name=t -c user.email=t@example.test commit-tree "$(git -C "$r" rev-parse 'HEAD^{tree}')" -p "$old" -m next)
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

# the machine-local cap and the sprint cap together
both() { fresh 10; touches T-1 src/a; t T-9 in-progress 1; touches T-9 src/b; arm 8 3 "${2:-null}"; printf '%s\n' "$1" > "$r/.ai-setup/.state/max-builders"; run "$bin" T-1 b1; }
both 1; assigned "sprint: while it is on, the sprint cap applies over .state/max-builders"
both 1 '"2026-01-02T00:00:00Z"'; refused "sprint: after off, .state/max-builders still lowers the cap" 'maxBuilders 1'
both abc; refused "sprint: a bad .state/max-builders still refuses and is named" '\.state/max-builders'

fresh 1 pool; touches T-1 src/a; t T-9 in-review; touches T-9 src/a; leases "$(lease t/T-9-x builder-t9)"; arm 8 1; run "$pooled" T-1 b1
assigned "sprint: the pool count uses the sprint cap, and an in-review ticket does not overlap"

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
mkdir "$tmp/stub"; cp "$here/ai-assign" "$here/_ai-lib.sh" "$here/_ai-ui.sh" "$tmp/stub/"
stub() { printf '#!/bin/sh\n%s\n' "$1" > "$tmp/stub/ai-risk"; chmod +x "$tmp/stub/ai-risk"; }
for body in 'exit 0' 'exit 1' 'echo maybe'; do
  stub "$body"; fresh 1; run "$tmp/stub/ai-assign" T-1 b1; refused "ai-risk '$body' refuses" 'ai-risk gave no verdict'
done
rm "$tmp/stub/ai-risk"; fresh 1; run "$tmp/stub/ai-assign" T-1 b1; refused "no ai-risk at all refuses" 'ai-risk gave no verdict'

# "uiScenes": true: a ready ticket must have its ## Scenes answered; work already under way is never stopped
ui() { # ui <status> [uiScenes JSON, or "none" for no key] [body]
  fresh 1; [ "${2:-true}" = none ] || jq -c --argjson v "${2:-true}" '.uiScenes = $v' "$r/.ai-setup/config.json" > "$r/c" && [ "${2:-true}" = none ] || mv "$r/c" "$r/.ai-setup/config.json"
  printf -- '---\nstatus: %s\nui: true\nassignee:\ntouches: src/a.ts\n---\n%b' "$1" "${3:-}" > "$r/.ai-setup/tickets/T-1-x.md"; }
all() { local k; printf '## Scenes\\n'; for k in empty typical packed short-beside-long several-short overlap longest-text last-valid-slot \
  in-progress growth past-year no-permission second-submit refused keyboard; do printf -- '- %s: test: x\\n' "$k"; done; }
ui ready; run "$bin" T-1 b1; refused "a ready ui: true ticket without ## Scenes is not assigned" 'needs a "## Scenes" section' 'T-1 is not assigned'
ui ready true "$(all)"; run "$bin" T-1 b1; assigned "a ready ui: true ticket with every scene answered"
for s in changes-requested blocked; do ui "$s"; run "$bin" T-1 b1; assigned "a $s ticket is not checked for scenes"; done
ui ready none; run "$bin" T-1 b1; assigned "no uiScenes key: a ready ui: true ticket is assigned as before"
ui ready false; run "$bin" T-1 b1; assigned "uiScenes false: assigned as before"
for v in '"true"' 1 null; do
  ui ready "$v" "$(all)"; run "$bin" T-1 b1; refused "uiScenes $v refuses and says what to write" '"uiScenes" .* must be true or false'
done
ui ready; echo nope > "$r/.ai-setup/config.json"; printf -- '- x · reviewer · PLAN APPROVED\n' >> "$r/.ai-setup/tickets/T-1-x.md"
run "$bin" T-1 b1; refused "an unreadable config cannot say the gate is off" 'cannot read .*config.json'
stubbed() { printf '#!/bin/sh\n%s\n' "$1" > "$tmp/stub/ai-ticket-check"; }
stub 'echo normal'
for body in 'exit 2' 'exit 127'; do
  stubbed "$body"; ui ready; run "$tmp/stub/ai-assign" T-1 b1; refused "a scenes check that fails ('$body') refuses" 'T-1 is not assigned'
done
rm "$tmp/stub/ai-ticket-check"; ui ready; run "$tmp/stub/ai-assign" T-1 b1; refused "no scenes check at all refuses" 'T-1 is not assigned'
ui ready none; run "$tmp/stub/ai-assign" T-1 b1; assigned "with the gate off the check is not even run"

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
remote; mkdir -p "$tmp/slow"; cp "$here/ai-assign" "$here/ai-risk" "$here/_ai-lib.sh" "$here/_ai-ui.sh" "$tmp/slow/"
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

# the log line's time: UTC with its zone, and the cap reads it on a pool (lines without the zone, above, still count)
iso() { jq -rn --argjson m "$1" 'now - $m * 60 | strftime("%Y-%m-%dT%H:%MZ")'; }
zoned() { fresh 1 pool; t T-9 in-progress; printf -- '- %s · orchestrator · ready → in-progress. Assigned to b-T-9.\n' "$(iso "$1")" >> "$r/.ai-setup/tickets/T-9-x.md"; run "$pooled" T-1 b1; }
fresh 1 pool; run "$pooled" T-1 b1
if grep -Eq '^- [0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}Z · orchestrator · ready → in-progress\. Assigned to b1\.$' "$r/.ai-setup/tickets/T-1-x.md"; then
  ok "the assignment line is written with a UTC time and its zone"; else no "the assignment line: $(tail -1 "$r/.ai-setup/tickets/T-1-x.md")"; fi
t T-2 ready; run "$pooled" T-2 b2
if [ "$rc" != 0 ] && says 'T-1 +b1 +in-progress'; then ok "the line it writes counts against the cap"; else no "the line it writes does not count (rc $rc: $out)"; fi
zoned 10; refused "a zoned line 10 minutes old counts" 'T-9 +b-T-9 +in-progress'
zoned 45; assigned "a zoned line 45 minutes old is not counted" 'not counted.* T-9'
exit $fail
