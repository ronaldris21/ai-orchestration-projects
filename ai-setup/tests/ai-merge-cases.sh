#!/usr/bin/env bash
# ai-merge: every failed check leaves the PR unmerged and the ticket, log.tsv and slot untouched; a merged PR is
# bookkept once. Throwaway origin and checkout per case, with a fake gh that really merges and a fake treehouse;
# every ai-* script and the lock are the real ones.
#   ai-merge-cases.sh [bin dir]   (ai-merge-mutations.sh passes copies with one check removed, and STOP_AT_RED=1)
# The cases are in `while part <n>; do ... done` blocks (_par.sh), which run side by side, each in its own copy of this
# suite with its own fixtures; with STOP_AT_RED every block runs here, one after another.
# A new case goes inside a block: outside one it fails the suite.
# ai-merge drops the caller's PATH and HOME, so the cases run a copy with the stubs added to its two fixed lines.
set -uo pipefail
# run-all: first
fail=0
. "$(dirname "$0")/_par.sh"; par_parts 4 "$@"
src_bin=${1:-$(cd "$(dirname "$0")/../bin" && pwd)}
top=$(cd "$(mktemp -d)" && pwd -P); trap 'rm -rf "${top:?}"' EXIT
mkdir -p "$top/stubs" "$top/home/.local/bin"
cat > "$top/stubs/gh" <<'EOS'
#!/usr/bin/env bash
FAKE=$(cat "$(dirname "$0")/../current")
echo "gh $*" >> "$FAKE/calls"; env | sed -n 's/^\([A-Za-z_][A-Za-z0-9_%]*\)=.*/\1/p' >> "$FAKE/gh-env"; echo "$HOME" >> "$FAKE/gh-home"
echo "hint: gh writes to stderr in agent sessions" >&2
mode() { grep -qx "$1" "$FAKE/modes" 2>/dev/null; }
# d holds the state of the PR asked about: $FAKE for PR 7, $FAKE/pr<n> for any other.
d=$FAKE; [ ! -d "$FAKE/pr${3:-}" ] || d=$FAKE/pr$3
o=$FAKE/origin.git; branch=$(cat "$d/branch"); base=$(cat "$d/base"); head=$(git -C "$o" rev-parse "refs/heads/$branch")
[ ! -f "$d/merged" ] || head=$(git -C "$o" rev-parse "$(cat "$d/merged")^2")
case "$1 $2" in
  "pr view")
    mode view-garbage && { echo "not json"; exit 0; }
    mode view-no-branch && branch=""
    mode view-fails-after-merge && [ -f "$d/merged" ] && exit 1
    mode stale-head && head=$(git -C "$o" rev-parse "refs/heads/$branch~1")
    mode merge-commit-elsewhere && [ -f "$d/merged" ] && echo "$(git -C "$o" rev-parse "$(cat "$d/merged")^2")" > "$FAKE/elsewhere"
    if [ -f "$FAKE/tried" ]; then
      mode view-fails-after-try && exit 1
      mode view-empty-after-try && exit 0
      mode view-garbage-after-try && { echo "not json"; exit 0; }
    fi
    state=OPEN m="" at=""; [ ! -f "$d/merged" ] || { state=MERGED; m=$(cat "$d/merged"); at=$(cat "$d/merged-at"); }; mode closed && state=CLOSED
    mode closed-after-try && [ -f "$FAKE/tried" ] && state=CLOSED
    labels=$(cat "$d/labels" 2>/dev/null | jq -R '{name: .}' | jq -sc .)
    mode labels-null && labels=null; mode labels-text && labels='"blocked"'
    jq -n --argjson labels "$labels" --arg s "$state" --arg b "$branch" --arg h "$head" --arg m "$m" --arg at "$at" --arg base "$base" --argjson n "$3" --argjson d "$([ -f "$d/draft" ] && echo true || echo false)" \
      '{number:$n,state:$s,isDraft:$d,headRefName:$b,headRefOid:$h,baseRefName:$base,mergeCommit:(if $m == "" then null else {oid:$m} end),mergedAt:(if $at == "" then null else $at end),labels:$labels}' |
      if mode labels-missing; then jq 'del(.labels)'; else cat; fi ;;
  "pr list")
    mode list-fails && exit 1; mode list-fails-after-merge && [ -f "$FAKE/merged" ] && exit 1
    mode list-empty && exit 0; mode list-garbage && { echo "not json"; exit 0; }
    limit=$(sed -n 's/.*--limit \([0-9]*\).*/\1/p' <<<"$*")
    for d in "$FAKE" "$FAKE"/pr*/; do
      d=${d%/}; [ -d "$d" ] || continue
      n=7; [ "$d" = "$FAKE" ] || n=${d##*/pr}
      b=$(cat "$d/branch"); state=OPEN m=""; h=$(git -C "$o" rev-parse -q --verify "refs/heads/$b" || git -C "$o" rev-parse -q --verify "refs/pull/$n/head") || continue
      [ ! -f "$d/merged" ] || { state=MERGED; m=$(cat "$d/merged"); h=$(git -C "$o" rev-parse "$m^2"); }
      [ ! -f "$d/closed" ] || state=CLOSED
      [ ! -f "$d/head" ] || h=$(cat "$d/head")
      jq -n --argjson n "$n" --arg s "$state" --arg b "$b" --arg h "$h" --arg m "$m" --argjson fork "$([ -f "$d/fork" ] && echo true || echo false)" \
        '{number:$n,state:$s,headRefName:$b,headRefOid:$h,isCrossRepository:$fork,mergeCommit:(if $m == "" then null else {oid:$m} end)}'
    done | jq -s . |
      if mode list-full; then jq --argjson l "$limit" '. + [range($l - length) | {number:(1000 + .),state:"MERGED",headRefName:"t/T-99-z",headRefOid:("0" * 40),isCrossRepository:false,mergeCommit:null}]'
      elif mode list-partial; then jq 'map(if .number == 8 then del(.isCrossRepository) else . end)'
      elif mode list-stale; then jq 'map(if .number == 7 then .state = "OPEN" else . end)'
      elif mode list-no-merge-commit; then jq 'map(.mergeCommit = null)'
      elif mode list-unknown-merge-commit; then jq 'map(if .mergeCommit then .mergeCommit.oid = "1" * 40 else . end)'
      else cat; fi |
      if [[ " $* " == *" --state open "* ]]; then jq 'map(select(.state == "OPEN"))'; else cat; fi |
      if mode search-lags && [[ " $* " == *" --search "* ]]; then jq 'map(select(.number != 8))'; else cat; fi ;;
  "pr ready") mode ready-fails && exit 1; mv "$d/draft" "$d/was-draft"; mode retarget-on-ready && echo main > "$d/base"; exit 0 ;;
  "pr merge")
    touch "$FAKE/tried"
    if mode merge-hangs; then touch "$FAKE/hanging"; until [ -f "$FAKE/go" ] || [ ! -d "$FAKE" ]; do /bin/sleep 0.1; done; [ ! -f "$FAKE/abort" ] || exit 1; fi
    mode merge-fails && { echo "GraphQL: Pull Request is not mergeable" >&2; exit 1; }
    mode merge-queued && exit 0
    mode retarget-on-merge && { base=main; echo main > "$d/base"; }
    if mode merges-newer-head; then head=$(git -C "$o" commit-tree -p "$head" -m newer "$head^{tree}")
    else [[ " $* " == *" --match-head-commit $head "* ]] || exit 1; fi
    tree=$(git -C "$o" merge-tree --write-tree "refs/heads/$base" "$head") || exit 1
    m=$(git -C "$o" commit-tree -p "refs/heads/$base" -p "$head" -m merge "$tree"); git -C "$o" update-ref "refs/heads/$base" "$m"
    echo "$m" > "$d/merged"; date -u +%Y-%m-%dT%H:%M:%SZ > "$d/merged-at"
    mode merge-answer-lost && exit 1; exit 0 ;;
  *) exit 1 ;;
esac
EOS
cat > "$top/stubs/treehouse" <<'EOS'
#!/usr/bin/env bash
FAKE=$(cat "$(dirname "$0")/../current" 2>/dev/null || cat "$(dirname "$0")/../../../current")
case $1 in
  status) grep -qx slots-unreadable "$FAKE/modes" && exit 1
    grep -qx slots-unreadable-after-merge "$FAKE/modes" && [ -f "$FAKE/merged" ] && exit 1; cat "$FAKE/slots.json" ;;
  return) grep -qx return-fails "$FAKE/modes" && exit 3
    # The slot changes hands between the listing and the return.
    ! grep -qx re-leased "$FAKE/modes" || [ "${3:-} ${4:-}" = "--if-lease-id L2" ] || [ -z "${3:-}" ] || exit 4
    echo "$2" >> "$FAKE/returned"
    jq --arg p "$2" 'map(select(.path != $p))' "$FAKE/slots.json" > "$FAKE/s" && mv "$FAKE/s" "$FAKE/slots.json" ;;
esac
EOS
# The confirm poll waits 2 s per try; every other sleep (the gate's fetch watchdog) stays real.
printf '#!/usr/bin/env bash\n[ "$1" = 2 ] || exec /bin/sleep "$@"\n' > "$top/stubs/sleep"
# ticket-appended: another agent appends to the ticket right after ai-merge copied it.
printf '#!/usr/bin/env bash\n/bin/cp "$@" || exit 1\nF=$(cat "%s/current")\nif grep -qx ticket-appended "$F/modes" 2>/dev/null && [[ "$*" == */merge.before ]]; then echo "- late entry" >> "$2"; fi\n' "$top" > "$top/stubs/cp"
chmod +x "$top/stubs/"*; cp "$top/stubs/treehouse" "$top/home/.local/bin/treehouse"
printf '[user]\n\tname = t\n\temail = t@t\n' > "$top/home/.gitconfig"
real_bin=$top/bin; cp -R "$src_bin" "$real_bin"
sed -i.bak -e "s#^export PATH=#export PATH=$top/stubs:#" -e "s#^export HOME=.*#export HOME=$top/home#" "$real_bin/ai-merge"
if grep -E '^export (PATH|HOME)=' "$real_bin/ai-merge" | grep -qv "=$top/"; then echo "FAIL  the copy would call the real gh or treehouse"; exit 1; fi
export PATH="$top/stubs:$PATH" HOME="$top/home" TREEHOUSE="$top/home/.local/bin/treehouse"
unset AI_SETUP_TICKETS AI_SETUP_COMPLAINTS AI_SETUP_PROJECT GH_REPO

fail=0 n=0 from=""
ok() { printf 'ok    %s\n' "$1"; }
bad() { printf 'FAIL  %s\n' "$1"; fail=1; [ -z "${STOP_AT_RED:-}" ] || exit 1; }
G() { git -C "$repo" "$@"; }
S() { git -C "$slot" "$@"; }
# gone <path>: takes a file or folder out of the fixture.
gone() { mv "$1" "$FAKE/gone.$RANDOM"; }
edit() { sed -i.bak "$1" "$2" && mv "$2.bak" "$FAKE/bak"; }
# fresh: PR 7 (t/T-1-x, 3 code lines and an image) approved at its head $A with a green record, its slot leased to b1.
fresh() {
  n=$((n + 1)); FAKE=$top/$n; echo "$FAKE" > "$top/current"; repo=$FAKE/repo slot=$FAKE/slot bin=$real_bin from=""
  mkdir -p "$FAKE"; echo t/T-1-x > "$FAKE/branch"; echo dev > "$FAKE/base"; : > "$FAKE/calls"; : > "$FAKE/modes"; : > "$FAKE/returned"
  git init -q --bare "$FAKE/origin.git"; git init -q -b dev "$repo"; G remote add origin "$FAKE/origin.git"
  p=$repo/projects/p; ai=$p/.ai-setup; mkdir -p "$ai/tickets" "$ai/runs/ci-sha" "$p/src"
  echo '{"riskPaths":["db/"]}' > "$ai/config.json"; printf 'tickets/\nruns/\n.state/\ncomplaints/\nlog.tsv\n' > "$ai/.gitignore"
  echo base > "$p/src/base.ts"; echo tool > "$repo/tool.sh"; echo '/human-required/' > "$repo/.gitignore"; : > "$repo/treehouse.toml"
  G add -A; G commit -qm base; G push -q origin dev dev:main
  G worktree add -q -b t/T-1-x "$slot" dev; sp=$slot/projects/p
  seq 3 > "$sp/src/a.ts"; printf 'PNG\0one' > "$sp/src/shot.png"; push feat; A=$H
  ticket=$ai/tickets/T-1-x.md
  printf -- '---\nid: T-1\nstatus: in-review\nassignee: b1\nrisk: normal\ntouches: src\n---\n\n## Log\n- 2026-12-24 · reviewer · REVIEW APPROVED @ %s. Fine.\n' "$A" > "$ticket"
  printf 'time\taction\tref\treason\n' > "$ai/log.tsv"
  jq -n --arg p "$slot" '[{name:"1",path:$p,status:"leased",branch:"t/T-1-x",lease_id:"L1",lease_holder:"b1",leased_at:"2026-12-01T02:54:26.825576-06:00",processes:[]},
    {name:"2",path:"/other",status:"leased",branch:"t/T-2-y",lease_id:"L9",lease_holder:"b1",leased_at:"2026-12-01T02:54:26-06:00",processes:[]},{name:"3",path:"/free",status:"available",branch:"t/T-1-x",lease_id:"",lease_holder:"",leased_at:null,processes:[]}]' > "$FAKE/slots.json"
}
slots() { jq "$1" "$FAKE/slots.json" > "$FAKE/s" && mv "$FAKE/s" "$FAKE/slots.json"; }
record() { jq -n --arg s "$1" "{sha:\$s,endSha:\$s,ok:true,clean:true,stages:[]} | ${2:-.}" > "$ai/runs/ci-sha/$1.json"; }
# push <message>: commit the slot, push it, and record a green CI run for the new head $H.
push() { S add -A; S commit -qm "$1" >/dev/null; S push -q origin HEAD:t/T-1-x HEAD:refs/pull/7/head; H=$(S rev-parse HEAD); record "$H"; }
says() { echo "- 2026-12-24 · $1" >> "$ticket"; }
reapprove() { says "reviewer · REVIEW APPROVED @ $H"; A=$H; }
# dev_moves <file>: someone else's commit lands on dev.
dev_moves() { mkdir -p "$(dirname "$repo/$1")"; echo "moved $1" >> "$repo/$1"; G add -A; G commit -qm "dev moves"; G push -q origin dev; }
merge_dev() { S fetch -q origin; S merge -q --no-edit origin/dev; push "merge dev"; }
mode() { printf '%s\n' "$@" > "$FAKE/modes"; }
own_bin() { bin=$FAKE/bin; cp -R "$real_bin" "$bin"; }
run() { [ $# -gt 0 ] || set -- 7 "$A"; (cd "${from:-$repo}" && "$bin/ai-merge" "$@") > "$FAKE/out" 2> "$FAKE/err"; rc=$?; }
state() { cat "$ticket" "$ai/log.tsv" "$FAKE/returned" | cksum; }
merges() { grep -c '^gh pr merge ' "$FAKE/calls"; }
readies() { grep -c '^gh pr ready ' "$FAKE/calls"; }
loglines() { grep -c 'merged PR #7 ' "$ai/log.tsv"; }
why() { echo "rc=$rc merges=$(merges) err: $(tr '\n' ' ' < "$FAKE/err" | cut -c1-300)"; }
# refused <label> <step> <merge calls> [args]: exit 1 at exactly that step (a later check that catches the same thing does
# not count), changes no bookkeeping.
refused() {
  local label=$1 step=$2 want=$3 before; shift 3; before=$(state); run "$@"
  if [ $rc -eq 1 ] && grep -q "refused at $step" "$FAKE/err" && [ "$(state)" = "$before" ] && [ "$(merges)" = "$want" ]; then ok "$label"; else bad "$label ($(why))"; fi
}
bookkept() { [ $rc -eq 0 ] && [ -f "$FAKE/merged" ] && [ "$(merges)" = 1 ] && grep -qx 'status: testing' "$ticket" && [ "$(loglines)" = 1 ] && [ "$(grep -c '· ai-merge · PR #7 merged' "$ticket")" = 1 ]; }
# landed <label>: exit 0, merged once, testing, one log line, one ticket entry, only the ticket's slot returned.
landed() { if bookkept && [ "$(cat "$FAKE/returned")" = "$slot" ] && ! grep -q /other "$FAKE/out"; then ok "$1"; else bad "$1 ($(why); $(grep status: "$ticket"); lines=$(loglines); returned=$(cat "$FAKE/returned"); out: $(cat "$FAKE/out"))"; fi; }
# kept <label> <reason>: landed, but the slot stays leased and the output names it and says why.
kept() { if bookkept && [ ! -s "$FAKE/returned" ] && grep -q "$2" "$FAKE/out"; then ok "$1"; else bad "$1 ($(why); returned=$(cat "$FAKE/returned"); out: $(cat "$FAKE/out"))"; fi; }
yes_no() { local label=$1; shift; if "$@"; then ok "$label"; else bad "$label"; fi; }
# gate_says <merge|ready> <shell code>: a gate that answers only that mode with the code; the other mode is the real one.
gate_says() {
  own_bin; mv "$bin/ai-review-gate" "$bin/real-gate"
  local want='[ "$1" != --merge ]'; [ "$1" = ready ] || want='[ "$1" = --merge ]'
  printf '#!/usr/bin/env bash\nFAKE=$(cat "%s/current")\nif %s; then %s; fi\nexec "$(dirname "$0")/real-gate" "$@"\n' "$top" "$want" "$2" > "$bin/ai-review-gate"; chmod +x "$bin/ai-review-gate"
}
# by_hand [base]: someone merged the PR without ai-merge.
by_hand() { gh pr merge 7 --merge --match-head-commit "$H" 2>/dev/null; }

while part 1; do
fresh; run; landed "approved, green, current PR lands and is bookkept"
yes_no "the merge is pinned to the checked head" grep -qx "gh pr merge 7 --merge --match-head-commit $A" "$FAKE/calls"
yes_no "a PR that is not a draft is not marked ready again" [ "$(readies)" = 0 ]
yes_no "earlier log entries are kept" grep -q "REVIEW APPROVED @ $A. Fine." "$ticket"
fresh; touch "$FAKE/draft"; run; landed "a draft PR is marked ready, then lands"
yes_no "ready comes before merge" [ "$(grep -oE '^gh pr (ready|merge) ' "$FAKE/calls" | tr -d ' \n')" = ghprreadyghprmerge ]
fresh; edit 's/in-review/verified/' "$ticket"; run; landed "a ticket QA already verified lands"
fresh; from=$p; run; landed "started from the project folder"
fresh; echo main > "$FAKE/base"; run; landed "a PR into main lands"

# --- CI record
for c in "ok false:.ok=false" "clean false:.clean=false" "HEAD moved during CI:.endSha=\"x\"" "another commit's record:.sha=\"x\"|.endSha=\"x\"" "no ok field:del(.ok)" "no endSha:del(.endSha)"; do
  fresh; record "$H" "${c#*:}"; refused "CI record: ${c%%:*}" "CI record" 0; done
fresh; gone "$ai/runs/ci-sha/$H.json"; refused "CI record: missing" "CI record" 0
fresh; echo '{' > "$ai/runs/ci-sha/$H.json"; refused "CI record: unreadable" "CI record" 0
fresh; : > "$ai/runs/ci-sha/$H.json"; refused "CI record: empty file" "CI record" 0
fresh; gone "$ai/runs/ci-sha"; refused "CI record: no records folder" "CI record" 0

# --- Environment: each attack is a variable that got past a check, or could.
forge() { mkdir -p "$1/.ai-setup/runs/ci-sha" "$1/.ai-setup/tickets"; echo '{"riskPaths":[]}' > "$1/.ai-setup/config.json"
  jq -n --arg s "$H" '{sha:$s,endSha:$s,ok:true,clean:true}' > "$1/.ai-setup/runs/ci-sha/$H.json"; cp "$ticket" "$1/.ai-setup/tickets/"; printf 'time\n' > "$1/.ai-setup/log.tsv"; }
fresh; forge "$FAKE/forge"; edit 's/in-review/changes-requested/' "$ticket"
export AI_SETUP_PROJECT=../forge; refused "AI_SETUP_PROJECT cannot pick another folder's ticket" "ticket status" 0; unset AI_SETUP_PROJECT
fresh; mkdir "$FAKE/copy"; cp -R "$repo/.git" "$FAKE/copy/.git"; forge "$FAKE/copy/projects/p"; edit 's/in-review/changes-requested/' "$ticket"
export GIT_COMMON_DIR=$FAKE/copy/.git; refused "GIT_COMMON_DIR cannot pick another checkout's ticket" "ticket status" 0; unset GIT_COMMON_DIR
fresh; forge "$FAKE/forge"; gone "$ai/runs/ci-sha/$H.json"
export AI_SETUP_CI_RECORDS=$FAKE/forge/.ai-setup/runs/ci-sha AI_SETUP_TICKETS=$FAKE/forge/.ai-setup/tickets; refused "AI_SETUP_CI_RECORDS and AI_SETUP_TICKETS cannot supply a record" "CI record" 0; unset AI_SETUP_CI_RECORDS AI_SETUP_TICKETS
fresh; echo more >> "$sp/src/a.ts"; push more; echo "awk() { echo $H; }" > "$FAKE/bashenv"
export BASH_ENV=$FAKE/bashenv; refused "BASH_ENV cannot replace the verdict parser" "approval" 0 7 "$H"
(cd "$repo" && bash "$bin/ai-merge" 7 "$H") > "$FAKE/out" 2> "$FAKE/err"; rc=$?; unset BASH_ENV
yes_no "started through bash, which reads BASH_ENV: refused" [ "$rc $(merges) $(grep -c 'run it directly' "$FAKE/err")" = "1 0 1" ]
fresh; record "$H" .ok=false; jq() { echo green; }; export -f jq; run; unset -f jq
yes_no "an exported function cannot turn a red record green" [ "$rc $(merges) $(grep -c 'refused at CI record' "$FAKE/err")" = "1 0 1" ]
fresh; record "$H" .ok=false; mkdir "$FAKE/evil"; printf '#!/bin/sh\necho green\n' > "$FAKE/evil/jq"; chmod +x "$FAKE/evil/jq"
oldpath=$PATH; PATH=$FAKE/evil:$PATH; refused "a jq earlier in PATH cannot turn a red record green" "CI record" 0; PATH=$oldpath
fresh; for v in GH_REPO=o/other GH_HOST=evil.example GH_TOKEN=x GIT_DIR=/nowhere GIT_WORK_TREE=/nowhere GIT_CONFIG_COUNT=1 AI_FRESH_BASE_NO_FETCH=1 AI_REVIEW_MIN_LINES=9999 BASE_REF=x DEPLOYED_REF=x; do export "${v?}"; done
HOME=$FAKE/evilhome run; unset GH_REPO GH_HOST GH_TOKEN GIT_DIR GIT_WORK_TREE GIT_CONFIG_COUNT AI_FRESH_BASE_NO_FETCH AI_REVIEW_MIN_LINES BASE_REF DEPLOYED_REF
landed "hostile variables change nothing"
yes_no "gh sees only the fixed environment" [ "$(sort -u "$FAKE/gh-env" | grep -vxE 'PWD|SHLVL|_|OLDPWD' | tr '\n' ' ')" = "GIT_TERMINAL_PROMPT HOME PATH " ]
yes_no "HOME comes from the user database" [ "$(sort -u "$FAKE/gh-home")" = "$top/home" ]

# --- Head, base, risk
fresh; mode stale-head; record "$(G rev-parse dev)"; refused "the PR's head is not the remote branch tip" "remote head" 0
fresh; G remote set-url origin "$FAKE/nowhere"; refused "fetch fails" "fetch: cannot fetch" 0
fresh; dev_moves projects/p/src/other.ts; refused "behind the base with code" "fresh base" 0
fresh; dev_moves docs/a.md; refused "behind the base with docs only" "fresh base: .*does not contain the tip" 0
fresh; mkdir "$sp/db"; echo x > "$sp/db/s.sql"; push risky; reapprove; refused "high-risk diff without an approved plan" "fresh base" 0
says "orchestrator · PLAN APPROVED"; says "b1 · review-and-simplify: ${H:0:12} approve 0/0"; run; landed "the same with a plan approved lands, ticket not marked risk: high"
# ai-merge asks ai-risk itself, whatever ai-fresh-base answered.
fresh; mkdir "$sp/db"; echo x > "$sp/db/s.sql"; push risky; reapprove; own_bin; printf '#!/bin/bash\necho fresh\n' > "$bin/ai-fresh-base"; refused "high-risk diff without a plan, let by ai-fresh-base" "risk:" 0
for r in 'exit 0' 'exit 1' 'echo normal; exit 1'; do
  fresh; own_bin; printf '#!/bin/bash\n%s\n' "$r" > "$bin/ai-risk"; refused "ai-risk gives no usable verdict ($r)" "fresh base: .*cannot tell" 0; done

# --- Verdicts
fresh; refused "approved SHA is not the one in the log" "approval" 0 7 "$(G rev-parse dev)"
fresh; echo more >> "$sp/src/a.ts"; push more; refused "an unreviewed head passed as the approved SHA" "approval" 0 7 "$H"
fresh; refused "a shortened approved SHA" "usage" 0 7 "${A:0:12}"
fresh; edit 's/in-review/changes-requested/' "$ticket"; refused "ticket is changes-requested" "ticket status" 0
for c in "a later REVIEW CHANGES:REVIEW CHANGES @ SHA (1 blocking)" "REVIEW CHANGES without a SHA:REVIEW CHANGES: 1 blocking" "REVIEW CHANGES in bold:**REVIEW CHANGES** @ SHA" \
  "REVIEW CHANGES with other words before the SHA:REVIEW CHANGES @ PR #7 SHA" "a withdrawal that quotes the approval:holding: read it again. The earlier REVIEW APPROVED @ SHA no longer stands" \
  "changes that quote the approval:REVIEW CHANGES (1 blocking), replaces REVIEW APPROVED @ SHA" "an approval withdrawn on the same line:REVIEW APPROVED @ SHA is withdrawn"; do
  fresh; says "reviewer-b · $(sed "s/SHA/$A/" <<<"${c#*:}")"; refused "verdict: ${c%%:*}" "approval" 0; done
fresh; says "reviewer · REVIEW CHANGES @ $A"; says "builder · addressed REVIEW CHANGES @ $A"; says "reviewer (opus) · REVIEW APPROVED @ $A (0 blocking), replaces the REVIEW CHANGES above"; says "builder · done"; run; landed "verdict: a new approval after REVIEW CHANGES lands"
fresh; touch "$FAKE/draft"; says "reviewer · REVIEW CHANGES @ $A"; refused "verdict: a later REVIEW CHANGES on a draft" "approval" 0; yes_no "that draft is not marked ready" [ "$(readies)" = 0 ]
# verdict <label> <want> <log lines>: the parser alone; want is the SHA or "none".
X=1111111111111111111111111111111111111111
verdict() { local got; printf '## Notes\n- x · reviewer · REVIEW APPROVED @ 2222222222222222222222222222222222222222\n## Log\n%b\n' "$3" > "$top/v.md"
  got=$(. "$src_bin/_ai-lib.sh"; ai_review_verdict "$top/v.md" 2>/dev/null) || got=none; if [ "$got" = "$2" ]; then ok "parser: $1"; else bad "parser: $1 (got $got)"; fi; }
verdict "the exact form" $X "- t · reviewer · REVIEW APPROVED @ $X"
verdict "a named reviewer, text after the SHA" $X "- t · reviewer-x · REVIEW APPROVED @ $X (PR #1). ok"
verdict "short SHA" none "- t · reviewer · REVIEW APPROVED @ ${X:0:12}"
verdict "41 characters" none "- t · reviewer · REVIEW APPROVED @ ${X}1"
verdict "words before the verdict" none "- t · reviewer · in-review. REVIEW APPROVED @ $X"
verdict "two approvals on one line" none "- t · reviewer · REVIEW APPROVED @ $X and REVIEW APPROVED @ $X"
verdict "not a reviewer" none "- t · builder · REVIEW APPROVED @ $X"
verdict "an approval outside the log" none "- t · builder · x"
verdict "any later reviewer line decides" none "- t · reviewer · REVIEW APPROVED @ $X\n- t · reviewer · wait"
verdict "a later reviewer line in another shape decides" none "- t · reviewer · REVIEW APPROVED @ $X\n* t Reviewer: stop"
verdict "indented detail under the approval is not a new line" $X "- t · reviewer · REVIEW APPROVED @ $X\n  - nit: reviewer note"

done
while part 2; do
# --- The patch after the approval
fresh; echo more >> "$sp/src/a.ts"; push more; refused "code pushed after the approval" "approval" 0
fresh; printf 'PNG\0two' > "$sp/src/shot.png"; push image; refused "image changed after the approval" "approval" 0
fresh; chmod +x "$sp/src/a.ts"; push chmod; refused "mode changed after the approval" "approval" 0
fresh; S mv projects/p/src/a.ts projects/p/src/b.ts; push mv; refused "file renamed after the approval" "approval" 0
fresh; printf '2\n1\n3\n' > "$sp/src/a.ts"; push order; refused "lines reordered after the approval" "approval" 0
fresh; echo evil >> "$slot/tool.sh"; push outside; from=$p; refused "change outside the project after the approval" "approval" 0
fresh; dev_moves projects/p/src/other.ts; merge_dev; run; landed "base merged in after the approval, same patch"

# --- ai-guard cannot see the gh calls inside ai-merge, so whatever it denies as a typed command, ai-merge refuses too.
# guard <command>: what ai-guard decides for that command, typed in the fixture's checkout.
guard() { jq -n --arg c "$1" --arg d "$p" '{tool_name:"Bash",tool_input:{command:$c},cwd:$d}' | "$real_bin/ai-guard" | jq -rs '.[0].hookSpecificOutput.permissionDecision // "allow"'; }
typed_merge() { guard "gh pr merge 7 --merge --match-head-commit $H"; }
typed_ready() { guard "gh pr ready 7"; }
fresh; touch "$FAKE/draft"; yes_no "guard parity: a good PR is allowed by the guard" [ "$(typed_ready) $(typed_merge)" = "allow allow" ]
fresh; record "$H" .ok=false; yes_no "guard parity: the guard denies the merge on a red record" [ "$(typed_merge)" = deny ]; refused "guard parity: ai-merge refuses it too" "CI record" 0
fresh; seq 60 > "$sp/src/big.ts"; push big; reapprove; touch "$FAKE/draft"
yes_no "guard parity: the guard denies ready without a review-and-simplify line" [ "$(typed_ready)" = deny ]; refused "guard parity: ai-merge refuses it too, at the gate" "ready gate" 0
export AI_REVIEW_MIN_LINES=9999; refused "AI_REVIEW_MIN_LINES cannot raise the gate's limit" "ready gate" 0; unset AI_REVIEW_MIN_LINES
yes_no "a denied ready is never sent" [ "$(readies)" = 0 ]
gone "$FAKE/draft"; refused "the self-review line is also needed when the PR already left draft" "ready gate" 0
says "builder · review-and-simplify: ${H:0:12} approve 0/0"; run; landed "with the self-review line it lands"
fresh; touch "$FAKE/draft"; dev_moves projects/p/src/other.ts; yes_no "guard parity: the guard denies ready behind the base" [ "$(typed_ready)" = deny ]; refused "guard parity: ai-merge refuses it too, behind the base" "fresh base" 0
for m in merge ready; do
  fresh; touch "$FAKE/draft"; gate_says $m 'echo "ai-review-gate: no"; exit 1'; refused "the $m gate denies" "$m gate" 0
  fresh; touch "$FAKE/draft"; gate_says $m 'exit 0'; refused "the $m gate says nothing" "$m gate" 0
  fresh; touch "$FAKE/draft"; gate_says $m 'echo "hint" >&2; exit 0'; refused "the $m gate answers only on stderr" "$m gate" 0
  fresh; touch "$FAKE/draft"; gate_says $m 'echo "ai-review-gate:  is not a ticket branch"; exit 0'; refused "the $m gate allows because it read no branch" "$m gate" 0
  yes_no "no ready or merge was sent" [ "$(readies) $(merges)" = "0 0" ]
done
fresh; gate_says merge "echo 'ai-review-gate: CI record for ${H:0:12} is ok and clean'; exit 1"; refused "the merge gate fails after printing an allow" "merge gate" 0
fresh; gate_says ready 'echo "ai-review-gate: not required: small"; exit 1'; refused "the ready gate fails after printing an allow" "ready gate" 0
fresh; gate_says merge 'echo "ai-review-gate: CI record for 000000000000 is ok and clean"; exit 0'; refused "the merge gate judged another head" "merge gate" 0
for h in "ai-ci-record:CI record" "ai-fresh-base:fresh base" "ai-risk:fresh base" "ai-patch-equiv:approval" "ai-review-gate:merge gate" "_ai-lib.sh:lock"; do
  fresh; dev_moves docs/a.md; merge_dev; own_bin; gone "$bin/${h%%:*}"; refused "${h%%:*} is missing" "${h#*:}" 0; done

# --- A head that changes ai-setup/ also needs run-all.sh's record: ai-merge's gate calls are where that is asked.
tooled() { fresh; mkdir -p "$slot/ai-setup/bin"; echo x > "$slot/ai-setup/bin/x"; push tooling; reapprove; touch "$FAKE/draft"; }
toolrec() { mkdir -p "$ai/runs/tooling-sha"
  jq -n --arg s "$H" '{sha:$s,endSha:$s,clean:true,ok:true,suites:[{name:"a-cases.sh",ok:true}]}' | jq "${1:-.}" > "$ai/runs/tooling-sha/$H.json"; }
tooled; refused "tooling: no test record" "merge gate: .*run-all.sh" 0
yes_no "tooling: that draft is not marked ready" [ "$(readies)" = 0 ]
tooled; toolrec '.ok = false'; refused "tooling: a record that is not green" "merge gate: .*not green" 0
tooled; toolrec; run; landed "tooling: with a green record it lands"

# --- The PR changes while it is judged
fresh; gate_says ready 'git -C "$FAKE/repo" commit -q --allow-empty -m race; git -C "$FAKE/repo" push -q origin dev'; refused "the base moves while the checks run" "fresh base: .*moved during the checks" 0
fresh; touch "$FAKE/draft"; gate_says ready 'out=$("$(dirname "$0")/real-gate" "$@"); echo main > "$FAKE/base"; echo "$out"; exit 0'; refused "retargeted before it leaves draft" "ready gate: .*into main" 0
yes_no "a retargeted draft is not marked ready" [ "$(readies)" = 0 ]
fresh; gate_says ready 'out=$("$(dirname "$0")/real-gate" "$@"); echo main > "$FAKE/base"; echo "$out"; exit 0'; refused "retargeted during the checks, not a draft" "same PR: .*into main" 0
fresh; touch "$FAKE/draft"; mode retarget-on-ready; refused "retargeted while it leaves draft" "same PR: .*into main" 0
fresh; gate_says ready 'out=$("$(dirname "$0")/real-gate" "$@"); git -C "$FAKE/slot" commit -q --allow-empty -m late; git -C "$FAKE/slot" push -q origin HEAD:t/T-1-x; echo "$out"; exit 0'; refused "pushed to during the checks" "same PR" 0
fresh; gate_says ready 'out=$("$(dirname "$0")/real-gate" "$@"); echo "- 2026-12-24 · reviewer · REVIEW CHANGES: 1 blocking" >> "$(ls "$FAKE"/repo/projects/p/.ai-setup/tickets/T-1-x.md)"; echo "$out"; exit 0'; run
yes_no "REVIEW CHANGES logged during the checks" [ "$rc $(merges) $(loglines) $(grep -c 'refused at approval' "$FAKE/err")" = "1 0 0 1" ]
fresh; dev_moves projects/p/src/other.ts; merge_dev; mode retarget-on-merge; refused "retargeted in the instant of the merge: no bookkeeping" "same PR: .*into main" 1
mode; refused "running that again does not bookkeep it either" "same PR: .*into main" 1
fresh; mode merges-newer-head; refused "merged at a head that was not checked: no bookkeeping" "same PR" 1

done
while part 3; do
# --- gh, ticket and arguments
fresh; touch "$FAKE/draft"; mode ready-fails; refused "marking ready fails" "ready:" 0
fresh; mode merge-fails; refused "the merge fails" "merge:" 1
fresh; mode merge-queued; refused "gh reports success but the PR stays open" "merge:" 1
fresh; mode merge-answer-lost; run; landed "the merge went through although gh failed"
fresh; mode view-garbage; refused "gh answers garbage" "read PR: gh gave no usable answer" 0
fresh; mode view-no-branch; refused "gh gives no branch name" "read PR: gh gave no usable answer" 0
fresh; mode closed; refused "closed PR" "read PR: .*is CLOSED" 0
fresh; echo t/T-9-none > "$FAKE/branch"; S push -q origin HEAD:t/T-9-none; refused "no ticket file" "ticket: no ticket T-9" 0
fresh; cp "$ticket" "$ai/tickets/T-1-twin.md"; refused "two ticket files share the ID" "ticket: .*both hold" 0
fresh; echo release > "$FAKE/branch"; S push -q origin HEAD:release; refused "not a ticket branch" "ticket: release is not a ticket branch" 0
fresh; echo t/T-2-parent > "$FAKE/base"; G push -q origin dev:t/T-2-parent; refused "stacked on an unmerged parent" "read PR: .*targets" 0
fresh; refused "PR is not a number" "usage" 0 "7;x" "$A"
fresh; refused "no approved SHA" "usage" 0 7
fresh; mode slots-unreadable; refused "the slot list cannot be read before the merge" "slot list" 0
fresh; gone "$ai/log.tsv"; mkdir "$ai/log.tsv"; run; yes_no "log.tsv not writable before the merge" [ "$rc $(merges)" = "1 0" ]

# --- Merged already
fresh; mode view-fails-after-merge; refused "the merge cannot be confirmed" "confirm" 1
mode; run; landed "rerun after an unconfirmed merge finishes the bookkeeping"
before=$(state); run; yes_no "a third run changes nothing" [ "$rc $(merges) $(state)" = "0 1 $before" ]
edit 's/^status: testing/status: done/' "$ticket"; edit '/merged PR/d' "$ai/log.tsv"; run
yes_no "only the missing log line is added; a later status stays" [ "$rc $(loglines) $(grep -c '^status: done' "$ticket")" = "0 1 1" ]
fresh; by_hand; edit 's/in-review/testing/' "$ticket"; printf 't\torchestrator\tT-1\tmerged PR #7 at %s (by hand) -> testing\n' "${H:0:7}" >> "$ai/log.tsv"; run; landed "a hand-written log line is not repeated"
fresh; by_hand; edit 's/in-review/done/' "$ticket"; refused "merged PR of a ticket that is already done" "ticket status" 1
fresh; by_hand; record "$H" .ok=false; refused "merged without a green record: no bookkeeping" "CI record" 1
fresh; echo more >> "$sp/src/a.ts"; push more; by_hand; refused "merged with unapproved code: no bookkeeping" "approval" 1
fresh; by_hand; git -C "$FAKE/origin.git" update-ref refs/heads/dev "$(G rev-parse dev)"; git -C "$slot" fetch -q "$FAKE/origin.git" "$(cat "$FAKE/merged")" 2>/dev/null
refused "the merge commit is not on the base" "fetch: cannot find the merge commit" 1
fresh; mode ticket-appended; run
yes_no "an entry appended during the update is not lost" [ "$rc $(grep -c 'late entry' "$ticket") $(grep -c 'status: in-review' "$ticket")" = "1 1 1" ]
mode; run; landed "the rerun keeps it and finishes"

# --- The pin: gone only when gh failed and GitHub still shows the PR open
pin() { [ -e "$ai/.state/merge.pin-7" ]; }
no_pin() { ! pin; }
fresh; mkdir -p "$ai/.state"; echo other > "$ai/.state/merge.pin-8"; echo other > "$ai/.state/merge.pin-70"
mode merge-fails; refused "a refused merge with the PR open is reported as before" "merge: .*is still OPEN" 1
yes_no "that refused merge leaves no pin" no_pin
yes_no "other PRs' pins stay" [ "$(cat "$ai/.state/merge.pin-8" "$ai/.state/merge.pin-70" | tr '\n' ' ')" = "other other " ]
for m in fails empty garbage; do
  fresh; mode merge-fails "view-$m-after-try"; refused "gh view $m after a failed merge: not confirmed" "confirm" 1
  yes_no "gh view $m: the pin stays" pin
done
fresh; mode merge-fails closed-after-try; refused "a failed merge, then the PR shows closed" "merge: .*is still CLOSED" 1
yes_no "closed is not open: the pin stays" pin
fresh; mode merge-queued; run; yes_no "gh succeeds and the PR stays open: the merge can still land, the pin stays" pin
fresh; mode merge-answer-lost view-fails-after-merge; refused "a merge GitHub took, with the reply and the reads lost" "confirm" 1
yes_no "that merge keeps its pin" pin
mode; echo main > "$FAKE/base"; refused "and the rerun still compares what landed with what was checked" "same PR: .*into main" 1
refused_then_pushed() { fresh; mode merge-fails; run; mode; : > "$FAKE/calls"; echo more >> "$sp/src/a.ts"; push more; }
refused_then_pushed; reapprove; by_hand; run; landed "merge refused, PR landed by hand at a new head: the rerun bookkeeps it"
refused_then_pushed; reapprove; record "$H" .ok=false; by_hand; refused "the same with a red record on the landed head" "CI record" 1
refused_then_pushed; by_hand; refused "the same without an approval of the landed head" "approval" 1

# --- Slots
fresh; slots '.[0].processes=[{"pid":1,"name":"node"}]'; run; kept "a slot with a live process is kept" "process may be running"
fresh; slots 'del(.[0].processes)'; run; kept "a slot whose processes are unknown is kept" "process may be running"
fresh; slots '.[0].lease_holder="reviewer-x"'; run; kept "a slot someone else holds is kept" "reviewer-x holds it"
fresh; edit 's/^assignee: b1/assignee:/' "$ticket"; slots '.[0].lease_holder=""'; run; kept "no assignee: the slot is kept" "holds it"
fresh; slots '.[0].leased_at="2099-01-01T00:00:00-06:00"'; run; kept "a slot leased after the merge is kept" "leased after the merge"
fresh; slots '.[0].leased_at="soon"'; run; kept "a slot with an unreadable lease time is kept" "leased after the merge"
fresh; slots '.[0].lease_id=""'; run; kept "a slot without a lease ID is kept" "no lease"
fresh; slots '.[0] |= (del(.lease_id) | .lease_holder="quarantined: worktree seeding failed")'; run; kept "a quarantined slot, which treehouse also calls leased, is kept" "no lease"
fresh; mode re-leased; run; kept "a slot that changes hands before the return is kept" "ai-slot:"
fresh; mode return-fails; run; kept "a slot that cannot be returned is named" "kept slot $slot"
mode; run; landed "rerun returns the slot without a second log line"
fresh; mode return-fails; run; mode; edit 's/^status: testing/status: in-progress/' "$ticket"; run
yes_no "a rerun after the ticket went back to its builder leaves the slot alone" [ "$rc $(loglines) $(cat "$FAKE/returned") $(grep -c 'has left testing' "$FAKE/out")" = "0 1  1" ]
fresh; S commit -q --allow-empty -m unpushed; run; kept "a slot with unpushed commits is kept" "not in the PR"
fresh; from=$slot; run; kept "the slot ai-merge runs in is kept" "this runs in it"
fresh; mode slots-unreadable-after-merge; run; kept "slots unreadable after the merge: said, not hidden" "return them by hand"
fresh; gone "$repo/treehouse.toml"; mode slots-unreadable; run; kept "a repository without a pool needs no treehouse" "no slot has"

# --- Lock and interruptions
# start: ai-merge in the background, stopped inside `gh pr merge`; $pid is ai-merge itself.
start() { mode merge-hangs; (cd "$repo" && exec "$bin/ai-merge" 7 "$A") > "$FAKE/out1" 2> "$FAKE/err1" & pid=$!; for _ in $(seq 200); do [ -f "$FAKE/hanging" ] && return; /bin/sleep 0.1; done; bad "background run reached the merge"; }
# Only the first run hangs, so without the lock the second one merges and the case fails instead of waiting for ever.
fresh; start; calls=$(cat "$FAKE/calls"); mode; run
yes_no "a second run exits 75 without calling gh" [ "$rc $(cat "$FAKE/calls")" = "75 $calls" ]
touch "$FAKE/go"; wait $pid; rc=$?; cp "$FAKE/out1" "$FAKE/out"; landed "the first run lands"
fresh; before=$(state); start; kill -TERM $pid; touch "$FAKE/abort" "$FAKE/go"; wait $pid; rc=$?
yes_no "interrupted: nothing recorded, the PR is not blamed" [ "$rc $(state) $(grep -c "Not a verdict on the PR" "$FAKE/err1")" = "130 $before 1" ]
mode; : > "$FAKE/calls"; run; landed "rerun after an interruption lands"
fresh; start; kill -9 $pid; wait $pid 2>/dev/null; mode; : > "$FAKE/calls"; run; landed "a killed run leaves no lock behind, even with its gh still alive"
touch "$FAKE/abort" "$FAKE/go"
done
while part 4; do
# --- A ticket with two pull requests: a reviewer line is set aside only when its commit is proven to be the other PR's.
# two [base branch]: fresh, plus PR 8 (t/T-1-y, from dev, or stacked on PR 7's branch) approved at its head $B. It is made
# in its own clone, so its commits reach the checkout only by a fetch. PR 7's approval is the older line.
two() {
  fresh; o2=$FAKE/other; git clone -q --no-checkout "$FAKE/origin.git" "$o2"
  git -C "$o2" checkout -q -b t/T-1-y "origin/${1:-dev}"
  mkdir -p "$o2/projects/p/src"; echo other > "$o2/projects/p/src/other-pr.ts"; git -C "$o2" add -A; git -C "$o2" commit -qm other
  push8; B=$H8; mkdir "$FAKE/pr8"; echo t/T-1-y > "$FAKE/pr8/branch"; echo dev > "$FAKE/pr8/base"
  says "reviewer · REVIEW APPROVED @ $B. Fine."
}
push8() { git -C "$o2" push -q origin HEAD:t/T-1-y HEAD:refs/pull/8/head; H8=$(git -C "$o2" rev-parse HEAD); record "$H8"; }
round8() { git -C "$o2" fetch -q origin; git -C "$o2" merge -q --no-edit origin/dev >/dev/null; push8; }
# other_pr <n> <branch>: one more open PR, at dev's tip.
other_pr() {
  git -C "$FAKE/origin.git" update-ref "refs/heads/$2" refs/heads/dev
  mkdir "$FAKE/pr$1"; echo "$2" > "$FAKE/pr$1/branch"; echo dev > "$FAKE/pr$1/base"
}
in_status() { grep -qx "status: $1" "$ticket"; }
detail() { echo "$(why); $(grep '^status:' "$ticket"); out: $(cat "$FAKE/out"); entries: $(grep 'ai-merge' "$ticket" | tr '\n' ' ')"; }
# waits <label> <pr> <open>: merged and bookkept, the ticket stays in review for the open PR, and no slot is returned.
waits() {
  if [ $rc -eq 0 ] && in_status in-review && grep -q "· ai-merge · PR #$2 merged .*; still open: $3 · stays in-review\.$" "$ticket" \
    && grep -q "merged PR #$2 .*-> in-review (still open: $3)$" "$ai/log.tsv" && [ ! -s "$FAKE/returned" ] && grep -q "stays in-review while $3 is open; after that, run this command again" "$FAKE/out"
  then ok "$1"; else bad "$1 ($(detail))"; fi
}
# leaves <label> <pr>: merged and bookkept, and the ticket is testing.
leaves() {
  if [ $rc -eq 0 ] && in_status testing && grep -q "· ai-merge · PR #$2 merged .*→ testing\.$" "$ticket" && grep -q "merged PR #$2 .*-> testing$" "$ai/log.tsv"
  then ok "$1"; else bad "$1 ($(detail))"; fi
}
records() { cat "$ticket" "$ai/log.tsv" | cksum; }
# same <label>: the run just made ended well and changed neither the ticket nor log.tsv.
same() { if [ $rc -eq 0 ] && [ "$(records)" = "$before" ]; then ok "$1"; else bad "$1 ($(detail))"; fi; }
X=1111111111111111111111111111111111111111
new_line='A rejection or any other line newer than the approval of #7 holds it: the reviewer writes a new line for #7'

# Either order. The second PR takes its base round, so it then holds the first one's reviewed commits too.
two; run 7 "$A"; waits "two PRs: the first lands and the ticket stays in review" 7 '#8'
yes_no "two PRs: the list is asked by the ticket's branch prefix, in every state" grep -q '^gh pr list --state all --search head:t/T-1 ' "$FAKE/calls"
before=$(records); run 7 "$A"; same "two PRs: the first, run again while the second is open, changes nothing"
round8; run 8 "$B"; leaves "two PRs: then the second lands and the ticket is testing" 8
before=$(records); run 7 "$A"; same "two PRs: the first, run again after the second, changes neither ticket nor log"
yes_no "two PRs: that run returns the first PR's slot" [ "$(cat "$FAKE/returned")" = "$slot" ]
two; run 8 "$B"; waits "two PRs, other order: the newer approval lands first" 8 '#7'
merge_dev; run 7 "$A"; leaves "two PRs, other order: the older approval lands after the newer one" 7
before=$(records); run 8 "$B"; same "two PRs, other order: the first, run again, changes nothing"
two; says "reviewer · REVIEW APPROVED @ $A"; run 7 "$A"; round8; run 8 "$B"; leaves "two PRs: the second lands although the first one's approval is the newer line" 8

# Lines that still count.
two; says "reviewer · REVIEW CHANGES @ $B. 1 blocking."; refused "a REVIEW CHANGES on the other PR stops this one while it is open" "approval" 0
reapprove; run; waits "until the reviewer writes a new line for this PR" 7 '#8'
two; says "reviewer · REVIEW CHANGES @ $A. 1 blocking."; refused "a newer REVIEW CHANGES on this PR cancels its approval" "approval" 0
two; run 8 "$B"; merge_dev; says "reviewer · REVIEW CHANGES @ $A"; refused "the same after the other PR landed" "approval" 1
for c in "a short SHA:REVIEW CHANGES @ ${B:0:12}" "an unknown SHA:REVIEW CHANGES @ $X" "no SHA:REVIEW CHANGES: 1 blocking" \
  "the other PR's SHA in a line of another shape:REVIEW CHANGES @ $B is what I hold"; do
  two; says "reviewer · ${c#*:}"; refused "two PRs: a line with ${c%%:*} counts" "approval" 0; done
two; says "reviewer · REVIEW CHANGES @ $A. PR #8, 1 blocking."; refused "two PRs: the words 'PR #8' prove nothing about this PR's own commit" "approval" 0
two; old=$(G rev-parse dev); run 8 "$B"; merge_dev; says "reviewer · REVIEW CHANGES @ $old"; refused "an old base commit that belongs to no PR still counts" "approval" 1

# The same for approvals, the only lines that can be set aside while the PR is open.
two; says "reviewer · REVIEW APPROVED @ ${B:0:12}"; refused "two PRs: an approval with a short SHA counts" "approval" 0
two; says "reviewer · REVIEW APPROVED @ $X"; refused "two PRs: an approval with an unknown SHA counts" "approval" 0
two; says "reviewer · REVIEW APPROVED @ $B, and the approved one too"; refused "two PRs: an approval that is not the exact verdict form counts" "approval" 0
two; old=$(G rev-parse dev); run 8 "$B"; merge_dev; says "reviewer · REVIEW APPROVED @ $old"; refused "an approval of an old base commit that belongs to no PR counts" "approval" 1

# The list: an answer that cannot be read, or that may be cut off, sets nothing aside.
for m in list-fails list-empty list-garbage list-full list-partial; do
  two; mode "$m"; refused "two PRs: $m sets nothing aside" "approval" 0
  yes_no "two PRs: $m is reported" grep -q 'cannot list the PRs of T-1' "$FAKE/err"; done
two; touch "$FAKE/pr8/fork"; refused "a fork's PR sets nothing aside" "approval" 0
two; git -C "$FAKE/origin.git" branch -q -m t/T-1-y t/T-10-y; echo t/T-10-y > "$FAKE/pr8/branch"; refused "another ticket's PR sets nothing aside" "approval" 0

# Only an open PR of this ticket, in this repository, keeps the ticket in review.
fresh; other_pr 10 t/T-10-z; run; landed "another ticket's open PR does not keep the ticket in review"
fresh; other_pr 10 t/T-1-fork; touch "$FAKE/pr10/fork"; run; landed "a fork's open PR does not keep the ticket in review"
fresh; other_pr 10 t/T-1-old; touch "$FAKE/pr10/closed"; run; landed "a closed PR does not keep the ticket in review"
fresh; other_pr 10 t/T-1; run; waits "an open PR on the bare ticket branch keeps it in review" 7 '#10'
two; run 7 "$A"; touch "$FAKE/pr8/closed"; run 7 "$A"
yes_no "the second PR closed unmerged: running the first again moves the ticket" [ "$rc $(grep -c '^status: testing' "$ticket") $(grep -c 'PR #7 merged' "$ticket") $(grep -c '· ai-merge · no other PR of T-1 is open any more (after PR #7) · in-review → testing' "$ticket")" = "0 1 1 1" ]
yes_no "and log.tsv has that move" grep -q "no other PR of T-1 open after PR #7 -> testing$" "$ai/log.tsv"
two; run 7 "$A"; round8; run 8 "$B"; edit 's/^status: testing/status: in-review/' "$ticket"; before=$(records); run 7 "$A"
same "a ticket back in review after both landed is not moved by running the first again"

# The list unreadable after the merge: nothing is guessed, and a rerun finishes.
fresh; mode list-fails-after-merge; run
yes_no "no list after the merge: exit 1, says to run it again, stays in review, slot kept" [ "$rc $(grep -c '^status: in-review' "$ticket") $(grep -c 'still open: unknown' "$ticket") $(loglines) $(cat "$FAKE/returned") $(grep -c 'is merged, bookkeeping is not finished.*run the same command again' "$FAKE/err")" = "1 1 1 1  1" ]
run; yes_no "still no list: the same again, and nothing is written twice" [ "$rc $(grep -c 'PR #7 merged' "$ticket") $(loglines)" = "1 1 1" ]
mode; run
yes_no "with the list back the rerun moves the ticket and returns the slot" [ "$rc $(grep -c '^status: testing' "$ticket") $(loglines) $(cat "$FAKE/returned")" = "0 1 1 $slot" ]
before=$(records); run; same "and a further run changes nothing"

# Stacked: a commit of the lower PR is in both heads, so its lines count for both until the lower one has landed.
two t/T-1-x; says "reviewer · REVIEW CHANGES @ $A. 1 blocking."; refused "stacked: a line on the lower PR's commit counts for the upper one" "approval" 0 8 "$B"
refused "stacked: and for the lower one" "approval" 0
two t/T-1-x; run 7 "$A"; waits "stacked: the upper PR's line does not stop the lower one" 7 '#8'
round8; says "reviewer · REVIEW CHANGES @ $A"; refused "stacked, lower landed: a rejection of it still counts for the upper PR" "approval" 1 8 "$B"
says "reviewer · REVIEW APPROVED @ $B"; says "reviewer · REVIEW APPROVED @ $A"; run 8 "$B"; leaves "stacked, lower landed: its approval does not" 8

# A rejection built on the approved commit may be of a commit this PR had and dropped, while another PR still holds it.
two t/T-1-x; says "reviewer · REVIEW CHANGES @ $B. 1 blocking."; refused "a rejected commit built on the approved one counts while the PR is open" "approval" 0
yes_no "and the refusal says why and what to do" grep -q "$new_line" "$FAKE/err"
reapprove; run; waits "a fresh line for this PR lets it through" 7 '#8'
two t/T-1-x; run 7 "$A"; says "reviewer · REVIEW CHANGES @ $B. 1 blocking."; run 7 "$A"
yes_no "once merged, a later rejection of the upper PR does not stop the bookkeeping" [ "$rc $(grep -c 'PR #7 merged' "$ticket")" = "0 1" ]

# A stacked PR can land this one's commits on another base: that proves nothing about a line on them.
two t/T-1-x; echo main > "$FAKE/pr8/base"; gh pr merge 8 --merge --match-head-commit "$B" 2>/dev/null
says "reviewer · REVIEW CHANGES @ $A. 1 blocking."; refused "a line on this PR's own unlanded commit counts, though a stacked PR landed it elsewhere" "approval" 1
two t/T-1-x; old=$A; echo 4 >> "$sp/src/a.ts"; push more; reapprove; echo main > "$FAKE/pr8/base"; gh pr merge 8 --merge --match-head-commit "$B" 2>/dev/null; by_hand; G fetch -q origin
says "reviewer · REVIEW CHANGES @ $old. 1 blocking."; refused "once merged, a rejection of an earlier commit of this PR still stops the bookkeeping, though a stacked PR landed it elsewhere" "approval" 2
# GitHub can still list the merged PR as open.
fresh; mode list-stale; run; landed "the merged PR listed as still open does not keep its own ticket in review"

# Only refs/pull/8/head still has the commits of a closed PR whose branch was deleted.
two; touch "$FAKE/pr8/closed"; git -C "$FAKE/origin.git" update-ref -d refs/heads/t/T-1-y; run; landed "a closed PR with its branch deleted: its verdict is still set aside"
# In this head and not in the base: it is this PR's own commit, whatever a stacked PR did with it.
two t/T-1-x; old=$A; echo 4 >> "$sp/src/a.ts"; push more; reapprove; echo main > "$FAKE/pr8/base"; gh pr merge 8 --merge --match-head-commit "$B" 2>/dev/null
says "reviewer · REVIEW CHANGES @ $old. 1 blocking."; refused "a line on an earlier commit of this PR counts, though a stacked PR landed it elsewhere" "approval" 1
two; says "reviewer · REVIEW CHANGES @ ${B:0:12}"; refused "two PRs: a short SHA counts, even of the other PR's commit" "approval" 0
two; says "reviewer · REVIEW CHANGES @ $B, and the approved one too"; refused "two PRs: a line that is not the exact verdict form counts" "approval" 0

# The other PR landed through a batch: GitHub reports it merged, with the batch's own merge of its head as mergeCommit.
batched() {
  local o=$FAKE/origin.git tree part
  tree=$(git -C "$o" merge-tree --write-tree refs/heads/dev "$B") && part=$(git -C "$o" commit-tree -p refs/heads/dev -p "$B" -m 'batch: T-1 (#8)' "$tree") || return 1
  git -C "$o" update-ref refs/heads/dev "$(git -C "$o" commit-tree -p refs/heads/dev -p "$part" -m 'batch into dev' "$tree")"
  echo "$part" > "$FAKE/pr8/merged"
}
two; batched; merge_dev; run; leaves "the other PR landed through a batch" 7
for m in list-no-merge-commit list-unknown-merge-commit; do
  two; batched; merge_dev; mode "$m"; refused "after a batch, $m sets nothing aside" "approval" 0; done

# While the PR is open every rejection counts, whichever PR it is about: a history can be shared and rewritten, so commits
# do not prove which PR a rejection was about.
# rewrite <git args>: PR 7's branch gets another history, and a green record for its new head $H.
rewrite() { S fetch -q origin; S "$@" >/dev/null 2>&1; S push -qf origin HEAD:t/T-1-x HEAD:refs/pull/7/head; H=$(S rev-parse HEAD); record "$H"; }
# holds8 <branch>: PR 8, whose head is PR 7's present one.
holds8() { mkdir "$FAKE/pr8"; echo "$1" > "$FAKE/pr8/branch"; echo dev > "$FAKE/pr8/base"; echo "$H" > "$FAKE/pr8/head"; S push -qf origin "$H:refs/pull/8/head"; }
fresh; rewrite commit --amend -m amended; says "reviewer · REVIEW CHANGES @ $H. 1 blocking."; holds8 t/T-1-y; rewrite reset --hard "$A"
refused "a rejection counts after an amend, though another PR holds its commit" "approval" 0
yes_no "and the refusal says what to do" grep -q "$new_line" "$FAKE/err"
for c in "another open PR:t/T-1-y" "a closed PR on the same branch:t/T-1-x"; do
  fresh; dev_moves projects/p/src/other.ts; rewrite rebase origin/dev; says "reviewer · REVIEW CHANGES @ $H. 1 blocking."; holds8 "${c#*:}"
  [ "${c#*:}" = t/T-1-y ] || touch "$FAKE/pr8/closed"
  dev_moves projects/p/src/more.ts; rewrite rebase origin/dev
  refused "a rejection counts after a rebase, though its commit is held by ${c%%:*}" "approval" 0
  says "reviewer · REVIEW APPROVED @ $H"; run 7 "$H"; yes_no "and a new line for this PR lets it through" [ "$rc $(merges)" = "0 1" ]
done
two; says "reviewer · REVIEW CHANGES @ $B"; says "reviewer · REVIEW APPROVED @ $B"; refused "a rejection of the other PR counts, though that PR is approved again" "approval" 0

# The open PRs are listed directly: the search index can lag behind.
two; reapprove; mode search-lags; run 7 "$A"; waits "an open PR that the search does not find yet keeps the ticket in review" 7 '#8'

# --- The label `blocked`
fresh; touch "$FAKE/draft"; echo blocked > "$FAKE/labels"; refused "a PR labelled blocked is refused, and the label named" "read PR: .*label .blocked." 0
yes_no "a blocked draft is not marked ready" [ "$(readies)" = 0 ]
fresh; touch "$FAKE/draft"; printf 'type:bug\nai-setup\n' > "$FAKE/labels"; run; landed "other labels change nothing"
for m in labels-missing labels-null labels-text; do
  fresh; touch "$FAKE/draft"; mode "$m"; refused "no readable label list ($m)" "read PR: .*label" 0
  yes_no "$m: not marked ready" [ "$(readies)" = 0 ]; done
block='out=$("$(dirname "$0")/real-gate" "$@"); echo blocked > "$FAKE/labels"; echo "$out"; exit 0'
fresh; touch "$FAKE/draft"; gate_says ready "$block"; refused "labelled blocked during the checks: the draft stays one" "ready gate: .*label .blocked." 0
yes_no "that draft is not marked ready" [ "$(readies)" = 0 ]
fresh; gate_says ready "$block"; refused "labelled blocked during the checks: not merged" "same PR: .*label .blocked." 0
fresh; by_hand; echo blocked > "$FAKE/labels"; run; landed "a PR that is already merged is bookkept whatever its labels"
done
exit $fail
