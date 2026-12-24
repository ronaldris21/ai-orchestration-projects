#!/usr/bin/env bash
# ai-merge: every failed check leaves the PR unmerged and the ticket, log.tsv and slot untouched; a merged PR is
# bookkept once. Throwaway origin and checkout per case, with a fake gh that really merges and a fake treehouse;
# ai-fresh-base, ai-patch-equiv, ai-review-gate, ai-risk, ai-slot and the lock are the real ones.
set -uo pipefail
real_bin=$(cd "$(dirname "$0")/../bin" && pwd)
top=$(cd "$(mktemp -d)" && pwd -P); trap 'rm -rf "${top:?}"' EXIT
mkdir -p "$top/stubs"
cat > "$top/stubs/gh" <<'EOS'
#!/usr/bin/env bash
echo "GH_REPO=${GH_REPO:-} $*" >> "$FAKE/calls"
echo "hint: gh writes to stderr in agent sessions" >&2
mode() { grep -qx "$1" "$FAKE/modes" 2>/dev/null; }
o=$FAKE/origin.git; branch=$(cat "$FAKE/branch"); head=$(git -C "$o" rev-parse "refs/heads/$branch")
[ ! -f "$FAKE/merged" ] || head=$(git -C "$o" rev-parse "$(cat "$FAKE/merged")^2")
case "$1 $2" in
  "pr view")
    mode view-garbage && { echo "not json"; exit 0; }
    mode view-no-branch && branch=""
    mode view-fails-after-merge && [ -f "$FAKE/merged" ] && exit 1
    mode stale-head && head=$(git -C "$o" rev-parse "refs/heads/$branch~1")
    state=OPEN m=""; [ ! -f "$FAKE/merged" ] || { state=MERGED; m=$(cat "$FAKE/merged"); }; mode closed && state=CLOSED
    jq -n --arg s "$state" --arg b "$branch" --arg h "$head" --arg m "$m" --arg base "$(cat "$FAKE/base")" --argjson n "$3" --argjson d "$([ -f "$FAKE/draft" ] && echo true || echo false)" \
      '{number:$n,state:$s,isDraft:$d,headRefName:$b,headRefOid:$h,baseRefName:$base,mergeCommit:(if $m == "" then null else {oid:$m} end)}' ;;
  "pr ready") mode ready-fails && exit 1; mv "$FAKE/draft" "$FAKE/was-draft" ;;
  "pr merge")
    if mode merge-hangs; then touch "$FAKE/hanging"; until [ -f "$FAKE/go" ]; do /bin/sleep 0.1; done; [ ! -f "$FAKE/abort" ] || exit 1; fi
    mode merge-fails && { echo "GraphQL: Pull Request is not mergeable" >&2; exit 1; }
    mode merge-queued && exit 0
    [[ " $* " == *" --match-head-commit $head "* ]] || exit 1
    base=refs/heads/$(cat "$FAKE/base")
    tree=$(git -C "$o" merge-tree --write-tree "$base" "$head") || exit 1
    m=$(git -C "$o" commit-tree -p "$base" -p "$head" -m merge "$tree"); git -C "$o" update-ref "$base" "$m"
    echo "$m" > "$FAKE/merged"
    mode merge-answer-lost && exit 1; exit 0 ;;
  *) exit 1 ;;
esac
EOS
cat > "$top/stubs/treehouse" <<'EOS'
#!/usr/bin/env bash
case $1 in
  status) grep -qx slots-unreadable "$FAKE/modes" 2>/dev/null && exit 1; cat "$FAKE/slots.json" ;;
  return) grep -qx return-fails "$FAKE/modes" 2>/dev/null && exit 3; echo "$2" >> "$FAKE/returned"
    jq --arg p "$2" 'map(select(.path != $p))' "$FAKE/slots.json" > "$FAKE/s" && mv "$FAKE/s" "$FAKE/slots.json" ;;
esac
EOS
# The confirm poll waits 2 s per try; every other sleep (the gate's fetch watchdog) stays real.
printf '#!/usr/bin/env bash\n[ "$1" = 2 ] || exec /bin/sleep "$@"\n' > "$top/stubs/sleep"
# ticket-appended: another agent appends to the ticket right after ai-merge copied it.
printf '#!/usr/bin/env bash\n/bin/cp "$@" || exit 1\nif grep -qx ticket-appended "$FAKE/modes" 2>/dev/null && [[ "$*" == */merge.before ]]; then echo "- late entry" >> "$2"; fi\n' > "$top/stubs/cp"
chmod +x "$top/stubs/"*
export PATH="$top/stubs:$PATH" GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
export TREEHOUSE=$top/stubs/treehouse
unset AI_SETUP_TICKETS AI_SETUP_COMPLAINTS AI_SETUP_PROJECT GH_REPO

fail=0 n=0 from=""
ok() { printf 'ok    %s\n' "$1"; }
bad() { printf 'FAIL  %s\n' "$1"; fail=1; }
G() { git -C "$repo" "$@"; }
S() { git -C "$slot" "$@"; }
# gone <path>: takes a file or folder out of the fixture.
gone() { mv "$1" "$FAKE/gone.$RANDOM"; }
edit() { sed -i.bak "$1" "$2" && mv "$2.bak" "$FAKE/bak"; }
# fresh: PR 7 (t/T-1-x, 3 code lines and an image) approved at its head $A with a green record, its slot leased.
fresh() {
  n=$((n + 1)); export FAKE=$top/$n; repo=$FAKE/repo slot=$FAKE/slot bin=$real_bin
  mkdir -p "$FAKE"; echo t/T-1-x > "$FAKE/branch"; echo dev > "$FAKE/base"; : > "$FAKE/calls"; : > "$FAKE/modes"; : > "$FAKE/returned"
  git init -q --bare "$FAKE/origin.git"; git init -q -b dev "$repo"; G remote add origin "$FAKE/origin.git"
  p=$repo/projects/p; ai=$p/.ai-setup; mkdir -p "$ai/tickets" "$ai/runs/ci-sha" "$p/src"
  echo '{"riskPaths":["db/"]}' > "$ai/config.json"; printf 'tickets/\nruns/\n.state/\ncomplaints/\nlog.tsv\n' > "$ai/.gitignore"
  echo base > "$p/src/base.ts"; echo tool > "$repo/tool.sh"; echo '/human-required/' > "$repo/.gitignore"
  G add -A; G commit -qm base; G push -q origin dev
  G worktree add -q -b t/T-1-x "$slot" dev; sp=$slot/projects/p
  seq 3 > "$sp/src/a.ts"; printf 'PNG\0one' > "$sp/src/shot.png"; push feat; A=$H
  ticket=$ai/tickets/T-1-x.md
  printf -- '---\nid: T-1\nstatus: in-review\nrisk: normal\ntouches: src\n---\n\n## Log\n- 2026-12-24 · reviewer · REVIEW APPROVED @ %s: fine\n' "${A:0:12}" > "$ticket"
  printf 'time\taction\tref\treason\n' > "$ai/log.tsv"
  jq -n --arg p "$slot" '[{name:"1",path:$p,status:"leased",branch:"t/T-1-x"},{name:"2",path:"/other",status:"leased",branch:"t/T-2-y"},{name:"3",path:"/free",status:"available",branch:""}]' > "$FAKE/slots.json"
}
record() { jq -n --arg s "$1" "{sha:\$s,endSha:\$s,ok:true,clean:true,stages:[]} | ${2:-.}" > "$ai/runs/ci-sha/$1.json"; }
# push <message>: commit the slot, push it, and record a green CI run for the new head $H.
push() { S add -A; S commit -qm "$1" >/dev/null; S push -q origin HEAD:t/T-1-x; H=$(S rev-parse HEAD); record "$H"; }
reapprove() { edit "s/REVIEW APPROVED @ [0-9a-f]*/REVIEW APPROVED @ $H/" "$ticket"; A=$H; }
# dev_moves <file>: someone else's commit lands on dev.
dev_moves() { mkdir -p "$(dirname "$repo/$1")"; echo "moved $1" >> "$repo/$1"; G add -A; G commit -qm "dev moves"; G push -q origin dev; }
merge_dev() { S fetch -q origin; S merge -q --no-edit origin/dev; push "merge dev"; }
mode() { printf '%s\n' "$@" > "$FAKE/modes"; }
own_bin() { bin=$FAKE/bin; cp -R "$real_bin" "$bin"; }
run() { [ $# -gt 0 ] || set -- 7 "$A"; (cd "${from:-$repo}" && "$bin/ai-merge" "$@") > "$FAKE/out" 2> "$FAKE/err"; rc=$?; }
state() { cat "$ticket" "$ai/log.tsv" "$FAKE/returned" | cksum; }
merges() { grep -c ' pr merge ' "$FAKE/calls"; }
loglines() { grep -c 'merged PR #7 ' "$ai/log.tsv"; }
why() { echo "rc=$rc merges=$(merges) err: $(tr '\n' ' ' < "$FAKE/err" | cut -c1-300)"; }
# refused <label> <step> <merge calls> [args]: exit 1, names the step, changes no bookkeeping.
refused() {
  local label=$1 step=$2 want=$3 before; shift 3; before=$(state); run "$@"
  if [ $rc -eq 1 ] && grep -q "ai-merge: .*$step" "$FAKE/err" && [ "$(state)" = "$before" ] && [ "$(merges)" = "$want" ]; then ok "$label"; else bad "$label ($(why))"; fi
}
# landed <label>: exit 0, merged once, testing, one log line, one ticket entry, only the ticket's slot returned.
landed() {
  if [ $rc -eq 0 ] && [ -f "$FAKE/merged" ] && [ "$(merges)" = 1 ] && grep -qx 'status: testing' "$ticket" && [ "$(loglines)" = 1 ] &&
    [ "$(grep -c '· ai-merge · PR #7 merged' "$ticket")" = 1 ] && [ "$(cat "$FAKE/returned")" = "$slot" ]; then ok "$1"; else bad "$1 ($(why); $(grep status: "$ticket"); lines=$(loglines); returned=$(cat "$FAKE/returned"))"; fi
}
yes_no() { local label=$1; shift; if "$@"; then ok "$label"; else bad "$label"; fi; }

fresh; run; landed "approved, green, current PR lands and is bookkept"
yes_no "the merge is pinned to the checked head" grep -q " pr merge 7 --merge --match-head-commit $A" "$FAKE/calls"
yes_no "earlier log entries are kept" grep -q "REVIEW APPROVED @ ${A:0:12}: fine" "$ticket"
fresh; touch "$FAKE/draft"; run; landed "a draft PR is marked ready, then lands"
yes_no "ready comes before merge" [ "$(grep -oE ' pr (ready|merge) ' "$FAKE/calls" | tr -d ' \n')" = prreadyprmerge ]
fresh; edit 's/in-review/verified/' "$ticket"; run; landed "a ticket QA already verified lands"
fresh; from=$p; run; from=""; landed "started from the project folder"

for c in "ok false:.ok=false" "clean false:.clean=false" "HEAD moved during CI:.endSha=\"x\"" "another commit's record:.sha=\"x\"|.endSha=\"x\"" "no ok field:del(.ok)"; do
  fresh; record "$H" "${c#*:}"; refused "CI record: ${c%%:*}" "CI record" 0; done
fresh; gone "$ai/runs/ci-sha/$H.json"; refused "CI record: missing" "CI record" 0
fresh; echo '{' > "$ai/runs/ci-sha/$H.json"; refused "CI record: unreadable" "CI record" 0
fresh; : > "$ai/runs/ci-sha/$H.json"; refused "CI record: empty file" "CI record" 0
fresh; gone "$ai/runs/ci-sha"; refused "CI record: no records folder" "CI record" 0
fresh; mkdir "$FAKE/forged"; mv "$ai/runs/ci-sha/$H.json" "$FAKE/forged/"
export AI_SETUP_CI_RECORDS=$FAKE/forged; refused "AI_SETUP_CI_RECORDS cannot supply a record" "CI record" 0; unset AI_SETUP_CI_RECORDS
fresh; export GH_REPO=o/other; run; unset GH_REPO; landed "GH_REPO cannot redirect the PR"
yes_no "gh never sees GH_REPO" [ "$(grep -c 'GH_REPO=o/other' "$FAKE/calls")" = 0 ]

fresh; mode stale-head; record "$(G rev-parse dev)"; refused "the PR's head is not the remote branch tip" "remote head" 0
fresh; G remote set-url origin "$FAKE/nowhere"; refused "fetch fails" "fetch" 0
fresh; dev_moves projects/p/src/other.ts; refused "behind the base with code" "fresh base" 0
fresh; dev_moves docs/a.md; refused "behind the base with docs only" "fresh base" 0
fresh; mkdir "$sp/db"; echo x > "$sp/db/s.sql"; push risky; reapprove; refused "high-risk diff without an approved plan" "fresh base" 0
echo "- 2026-12-24 · reviewer · PLAN APPROVED" >> "$ticket"; refused "high-risk diff, ticket not marked risk: high" "risk" 0

fresh; refused "approved SHA is not the one in the log" "approval" 0 7 "$(G rev-parse dev)"
fresh; refused "approved SHA does not exist" "approval" 0 7 deadbeefdeadbeef
fresh; echo "- 2026-12-24 · reviewer-b · REVIEW CHANGES @ ${A:0:12}: no" >> "$ticket"; refused "a later REVIEW CHANGES" "approval" 0
fresh; edit '/REVIEW/d' "$ticket"; refused "no verdict in the log" "approval" 0
fresh; edit 's/in-review/changes-requested/' "$ticket"; refused "ticket is changes-requested" "ticket status" 0
fresh; echo more >> "$sp/src/a.ts"; push more; refused "code pushed after the approval" "approval" 0
fresh; printf 'PNG\0two' > "$sp/src/shot.png"; push image; refused "image changed after the approval" "approval" 0
fresh; chmod +x "$sp/src/a.ts"; push chmod; refused "mode changed after the approval" "approval" 0
fresh; S mv projects/p/src/a.ts projects/p/src/b.ts; push mv; refused "file renamed after the approval" "approval" 0
fresh; echo evil >> "$slot/tool.sh"; push outside; from=$p; refused "change outside the project after the approval" "approval" 0; from=""
fresh; dev_moves projects/p/src/other.ts; merge_dev; run; landed "base merged in after the approval, same patch"

for h in ai-fresh-base ai-risk ai-patch-equiv ai-review-gate; do
  fresh; dev_moves docs/a.md; merge_dev; own_bin; gone "$bin/$h"; refused "$h is missing" "refused at" 0; done

# ai-guard cannot see the gh calls inside ai-merge, so whatever it denies as a typed command, ai-merge refuses too.
# guard <command>: what ai-guard decides for that command, typed in the fixture's checkout.
guard() { jq -n --arg c "$1" --arg d "$p" '{tool_name:"Bash",tool_input:{command:$c},cwd:$d}' | "$real_bin/ai-guard" | jq -rs '.[0].hookSpecificOutput.permissionDecision // "allow"'; }
readies() { grep -c ' pr ready ' "$FAKE/calls"; }
typed_merge() { guard "gh pr merge 7 --merge --match-head-commit $H"; }
typed_ready() { guard "gh pr ready 7"; }
fresh; touch "$FAKE/draft"; yes_no "guard parity: a good PR is allowed by the guard" [ "$(typed_ready) $(typed_merge)" = "allow allow" ]
fresh; record "$H" .ok=false; yes_no "guard parity: the guard denies the merge on a red record" [ "$(typed_merge)" = deny ]; refused "guard parity: ai-merge refuses it too" "CI record" 0
fresh; seq 60 > "$sp/src/big.ts"; push big; reapprove; touch "$FAKE/draft"
yes_no "guard parity: the guard denies ready without a review-and-simplify line" [ "$(typed_ready)" = deny ]; refused "guard parity: ai-merge refuses it too, at the gate" "ready gate" 0
export AI_REVIEW_MIN_LINES=9999; refused "AI_REVIEW_MIN_LINES cannot raise the gate's limit" "ready gate" 0; unset AI_REVIEW_MIN_LINES
yes_no "a denied ready is never sent" [ "$(readies)" = 0 ]
fresh; touch "$FAKE/draft"; dev_moves projects/p/src/other.ts; yes_no "guard parity: the guard denies ready behind the base" [ "$(typed_ready)" = deny ]; refused "guard parity: ai-merge refuses it too, behind the base" "fresh base" 0
# gate_says <merge|ready> <shell code>: a gate that answers only that mode with the code; the other mode is the real one.
gate_says() {
  own_bin; mv "$bin/ai-review-gate" "$bin/real-gate"
  local want='[ "$1" != --merge ]'; [ "$1" = ready ] || want='[ "$1" = --merge ]'
  printf '#!/usr/bin/env bash\nif %s; then %s; fi\nexec "$(dirname "$0")/real-gate" "$@"\n' "$want" "$2" > "$bin/ai-review-gate"; chmod +x "$bin/ai-review-gate"
}
for m in merge ready; do
  fresh; touch "$FAKE/draft"; gate_says $m 'echo "ai-review-gate: no"; exit 1'; refused "the $m gate denies" "$m gate" 0
  fresh; touch "$FAKE/draft"; gate_says $m 'exit 0'; refused "the $m gate says nothing" "$m gate" 0
  fresh; touch "$FAKE/draft"; gate_says $m 'echo "hint" >&2; exit 0'; refused "the $m gate answers only on stderr" "$m gate" 0
  fresh; touch "$FAKE/draft"; gate_says $m 'echo "ai-review-gate:  is not a ticket branch"; exit 0'; refused "the $m gate allows because it read no branch" "$m gate" 0
  yes_no "no ready or merge was sent" [ "$(readies) $(merges)" = "0 0" ]
done
fresh; gate_says merge 'echo "ai-review-gate: CI record for 000000000000 is ok and clean"; exit 0'; refused "the merge gate judged another head" "merge gate" 0
fresh; gate_says merge 'git -C "$FAKE/repo" commit -q --allow-empty -m race; git -C "$FAKE/repo" push -q origin dev'; refused "the base moves while the checks run" "moved during the checks" 0
fresh; mode view-no-branch; refused "gh gives no branch name" "read PR" 0

fresh; touch "$FAKE/draft"; mode ready-fails; refused "marking ready fails" "ready" 0
fresh; mode merge-fails; refused "the merge fails" "merge" 1
fresh; mode merge-queued; refused "gh reports success but the PR stays open" "merge" 1
fresh; mode merge-answer-lost; run; landed "the merge went through although gh failed"
fresh; mode view-garbage; refused "gh answers garbage" "read PR" 0
fresh; mode closed; refused "closed PR" "read PR" 0
fresh; echo t/T-9-none > "$FAKE/branch"; S push -q origin HEAD:t/T-9-none; refused "no ticket file" "ticket" 0
fresh; cp "$ticket" "$ai/tickets/T-1-twin.md"; refused "two ticket files share the ID" "ticket" 0
fresh; echo release > "$FAKE/branch"; S push -q origin HEAD:release; refused "not a ticket branch" "ticket" 0
fresh; echo t/T-2-parent > "$FAKE/base"; G push -q origin dev:t/T-2-parent; refused "stacked on an unmerged parent" "read PR" 0
fresh; refused "PR is not a number" "usage" 0 "7;x" "$A"
fresh; refused "no approved SHA" "usage" 0 7
fresh; mode slots-unreadable; refused "the slot list cannot be read before the merge" "slot" 0
fresh; gone "$ai/log.tsv"; mkdir "$ai/log.tsv"; run; yes_no "log.tsv not writable before the merge" [ "$rc $(merges)" = "1 0" ]

fresh; mode view-fails-after-merge; refused "the merge cannot be confirmed" "confirm" 1
mode; run; landed "rerun after an unconfirmed merge finishes the bookkeeping"
before=$(state); run; yes_no "a third run changes nothing" [ "$rc $(merges) $(state)" = "0 1 $before" ]
edit 's/^status: testing/status: done/' "$ticket"; edit '/merged PR/d' "$ai/log.tsv"; run
yes_no "only the missing log line is added; a later status stays" [ "$rc $(loglines) $(grep -c '^status: done' "$ticket")" = "0 1 1" ]
fresh; mode view-fails-after-merge; run; mode; edit 's/in-review/testing/' "$ticket"; printf 't\torchestrator\tT-1\tmerged PR #7 at %s (by hand) -> testing\n' "${H:0:7}" >> "$ai/log.tsv"; run; landed "a hand-written log line is not repeated"
fresh; mode view-fails-after-merge; run; mode; edit 's/in-review/done/' "$ticket"; refused "merged PR of a ticket that is already done" "ticket status" 1
fresh; mode view-fails-after-merge; run; mode; record "$H" .ok=false; refused "merged without a green record: no bookkeeping" "CI record" 1
fresh; echo more >> "$sp/src/a.ts"; push more; (cd "$repo" && gh pr merge 7 --merge --match-head-commit "$H" 2>/dev/null); refused "merged with unapproved code: no bookkeeping" "approval" 1
fresh; mode ticket-appended; run
yes_no "an entry appended during the update is not lost" [ "$rc $(grep -c 'late entry' "$ticket") $(grep -c 'status: in-review' "$ticket")" = "1 1 1" ]
mode; run; landed "the rerun keeps it and finishes"
fresh; mode return-fails; run
yes_no "a slot that cannot be returned is named" [ "$rc $(loglines) $(grep -c "is merged.*$slot" "$FAKE/err")" = "1 1 1" ]
mode; run; landed "rerun returns the slot without a second log line"
fresh; S commit -q --allow-empty -m unpushed; run; yes_no "a slot with unpushed commits is kept" [ "$rc $(loglines) $(cat "$FAKE/returned")" = "1 1 " ]

# start: ai-merge in the background, stopped inside `gh pr merge`; $pid is ai-merge itself.
start() { mode merge-hangs; (cd "$repo" && exec "$bin/ai-merge" 7 "$A") > "$FAKE/out1" 2> "$FAKE/err1" & pid=$!; for _ in $(seq 100); do [ -f "$FAKE/hanging" ] && return; /bin/sleep 0.1; done; bad "background run reached the merge"; }
fresh; start; calls=$(cat "$FAKE/calls"); run
yes_no "a second run exits 75 without calling gh" [ "$rc $(cat "$FAKE/calls")" = "75 $calls" ]
touch "$FAKE/go"; wait $pid; rc=$?; landed "the first run lands"
fresh; before=$(state); start; kill -TERM $pid; touch "$FAKE/abort" "$FAKE/go"; wait $pid; rc=$?
yes_no "interrupted: nothing recorded, the PR is not blamed" [ "$rc $(state) $(grep -c "Not a verdict on the PR" "$FAKE/err1")" = "130 $before 1" ]
mode; : > "$FAKE/calls"; run; landed "rerun after an interruption lands"
fresh; start; kill -9 $pid; wait $pid 2>/dev/null; mode; : > "$FAKE/calls"; run; landed "a killed run leaves no lock behind, even with its gh still alive"
touch "$FAKE/abort" "$FAKE/go"
exit $fail
