#!/usr/bin/env bash
# ai-guard on `gh pr ready`: a qualifying ticket diff needs a review-and-simplify line for the PR head.
# Builds a throwaway repo, tickets and a fake `gh`, then feeds ai-guard hook JSON.
set -uo pipefail
# run-all: first
. "$(dirname "$0")/_par.sh"
g=${1:-$(cd "$(dirname "$0")/.." && pwd)/bin/ai-guard}
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
repo=$tmp/repo tickets=$tmp/repo/p/.ai-setup/tickets
mkdir -p "$tmp/bin" "$tmp/prs"
cat > "$tmp/bin/gh" <<'EOF'
#!/usr/bin/env bash
# The real gh writes hints to stderr in agent sessions, before its JSON.
echo "hint: if you need to wait for this pull request, run gh event listen" >&2
[ ! -f "$FAKE_PRS/raw-$3" ] || { cat "$FAKE_PRS/raw-$3"; exit "$(cat "$FAKE_PRS/rc-$3")"; }
[ ! -f "$FAKE_PRS/garbage" ] || { echo "not json"; exit 0; }
d=$FAKE_PRS; r=$(basename "$(git rev-parse --show-toplevel 2>/dev/null)"); [ -d "$FAKE_PRS/$r" ] && d=$FAKE_PRS/$r
[ "$1 $2" = "pr view" ] && [ -f "$d/$3" ] || { echo "no pull requests found" >&2; exit 1; }
b=$(cat "$d/$3")
base=dev; [ ! -f "$d/base-$3" ] || base=$(cat "$d/base-$3")
jq -n --arg b "$b" --arg o "$(git rev-parse "refs/heads/$b")" --argjson n "$3" --arg base "$base" '{number:$n,headRefName:$b,headRefOid:$o,baseRefName:$base}'
EOF
chmod +x "$tmp/bin/gh"
export PATH="$tmp/bin:$PATH" FAKE_PRS="$tmp/prs" AI_SETUP_TICKETS="$tickets"
G() { git -C "$repo" "$@"; }
git init -q --bare "$tmp/origin.git"
git init -q -b dev "$repo"; G config user.email t@t; G config user.name t; G remote add origin "$tmp/origin.git"
echo base > "$repo/README.md"; mkdir -p "$tickets"; echo '{"riskPaths":["db/"]}' > "$repo/p/.ai-setup/config.json"
printf 'p/.ai-setup/tickets/\np/.ai-setup/runs/\n' > "$repo/.gitignore"; G add -A; G commit -qm base; G push -q origin dev dev:main
lines() { mkdir -p "$(dirname "$repo/$1")"; seq "$2" | sed 's/^/line /' > "$repo/$1"; }
# pr <n> <branch> <file:lines>...: commit the files on a new branch from dev, register PR n.
pr() { local n=$1 b=$2 f; shift 2; G switch -q -c "$b" dev
  for f in "$@"; do lines "${f%%:*}" "${f##*:}"; done
  G add -A; G commit -qm "$b"; G push -q origin "$b"; echo "$b" > "$tmp/prs/$n"; G switch -q dev; }
ticket() { printf -- '---\nid: %s\nstatus: in-progress\n%s---\n\n## Log\n%s' "$1" "${2:-}" "${3:-}" > "$tickets/$1-x.md"; }
APPROVED=$'- 2026-12-06 10:00 · reviewer · PLAN APPROVED @ 2026-12-06\n'
logline() { echo "- 2026-12-06 12:00 · builder · review-and-simplify: $2" >> "$tickets/$1-x.md"; }
sha12() { G rev-parse "refs/heads/$1" | cut -c1-12; }
pr 1 t/T-1-code src/a.ts:60;                 ticket T-1
pr 2 t/T-2-docs docs/guide.md:200 README.md:40; ticket T-2
pr 3 t/T-3-tests src/a.test.ts:100 tests/x.sh:30; ticket T-3
pr 4 t/T-4-tiny src/b.ts:10;                 ticket T-4
pr 5 t/T-5-risky db/schema.sql:10;           ticket T-5 '' "$APPROVED"
pr 6 t/T-6-flagged src/c.ts:10;              ticket T-6 $'risk: high\n' "$APPROVED"
pr 7 t/tooling-thing src/d.ts:60
pr 8 t/T-8-lock pnpm-lock.yaml:900 src/e.ts:5; ticket T-8
pr 9 t/T-9-conflict src/other.ts:3;          ticket T-9
pr 10 t/T-10-unplanned db/schema.sql:10;     ticket T-10 $'risk: high\n'
pr 11 t/T-11-drift db/x.sql:3;               ticket T-11 $'touches: src/a.ts\n'
pr 14 t/T-14-late late/x.ts:3;                ticket T-14; echo main > "$tmp/prs/base-14"

fail=0
check() { local want=$1 label=$2 cmd=$3 got
  got=$(jq -n --arg c "$cmd" --arg d "$repo" '{tool_name:"Bash",tool_input:{command:$c},cwd:$d}' | "$g" | jq -r '.hookSpecificOutput.permissionDecision // "allow"' 2>/dev/null)
  [ -z "$got" ] && got=allow
  if [ "$got" = "$want" ]; then printf 'ok    %-5s %s\n' "$got" "$label"; else printf 'FAIL  %-5s %s (want %s)\n' "$got" "$label" "$want"; fail=1; fi; }

check deny  "qualifying diff (60 code lines), no line"              "gh pr ready 1"
check deny  "same, inside a list (cd && gh pr ready)"                "cd /tmp && gh pr ready 1 2>&1 | tail -1"
logline T-1 "$(sha12 t/T-1-code) approve"
check deny  "malformed line (no fixed/total)"                        "gh pr ready 1"
logline T-1 "$(sha12 t/T-1-code) comment 2/3"
check allow "line for the PR head"                                   "gh pr ready 1"
G switch -q t/T-1-code; lines src/a.ts 70; G commit -qam more; G push -q origin t/T-1-code; G switch -q dev
check deny  "stale-sha line (code changed after the line)"           "gh pr ready 1"
logline T-1 "$(sha12 t/T-1-code) approve 0/0"
check allow "new line for the new head"                              "gh pr ready 1"
check allow "docs-only diff"                                         "gh pr ready 2"
check allow "test-only diff"                                         "gh pr ready 3"
check allow "tiny diff (10 lines)"                                   "gh pr ready 4"
check deny  "tiny diff in riskPaths (ai-risk high)"                  "gh pr ready 5"
logline T-5 "$(sha12 t/T-5-risky) approve 0/0"
check allow "high by its diff, plan approved, no risk: flag"         "gh pr ready 5"
check deny  "tiny diff, ticket risk: high"                           "gh pr ready 6"
check allow "non-ticket branch"                                      "gh pr ready 7"
check allow "lockfile churn plus 5 code lines"                       "gh pr ready 8"
check allow "--undo (back to draft)"                                 "gh pr ready 5 --undo"
check deny  "no PR number"                                           "gh pr ready"
check deny  "PR number in a shell variable"                          'gh pr ready "$PR"'
touch "$tmp/prs/garbage"
check deny  "gh answers without PR data: deny, not allow"          "gh pr ready 1"
rm "$tmp/prs/garbage"
check allow "gh pr ready inside a commit message"                    "git commit -m 'run gh pr ready 5 later'"
check allow "other gh pr commands"                                   "gh pr view 5"

# Binary files (screenshot baselines) count toward the size threshold, 10 lines each, wherever they are.
png() { mkdir -p "$(dirname "$repo/$1")"; { printf '\x89PNG\r\n\x1a\n\0\0\0'; printf '%s %s' "$1" "$2"; } > "$repo/$1"; }
# binpr <n> <branch> <count> [code lines]: a PR adding <count> baselines, plus code lines.
binpr() { local n=$1 b=$2 i; G switch -q -c "$b" dev
  for i in $(seq "$3"); do png "tests/e2e/__screenshots__/$n-$i.png" one; done
  [ -z "${4:-}" ] || lines "src/bin$n.ts" "$4"
  G add -A; G commit -qm "$b"; G push -q origin "$b"; echo "$b" > "$tmp/prs/$n"; G switch -q dev; }
binpr 31 t/T-31-shots 6;        ticket T-31
binpr 32 t/T-32-fewshots 5;     ticket T-32
binpr 33 t/T-33-mixed 2 35;     ticket T-33
check deny  "6 binary files only (60)"                               "gh pr ready 31"
check allow "5 binary files only (50, not over the limit)"           "gh pr ready 32"
check deny  "2 binary files plus 35 code lines (55)"                 "gh pr ready 33"
logline T-31 "$(sha12 t/T-31-shots) approve 0/0"
check allow "binary diff with a line for the head"                   "gh pr ready 31"
G switch -q t/T-31-shots; png tests/e2e/__screenshots__/31-1.png two; G commit -qam reshoot; G push -q origin t/T-31-shots; G switch -q dev
check deny  "only a baseline changed after the line (not patch-equivalent)" "gh pr ready 31"

# Base freshness: the gate also requires ai-fresh-base <head branch> origin/<base> to exit 0.
logline T-10 "$(sha12 t/T-10-unplanned) approve 0/0"
check deny  "unplanned risk high, review line present (ai-fresh-base exit 3)"             "gh pr ready 10"
lines src/other.ts 5; G add -A; G commit -qm "dev moves"; G push -q origin dev
check deny  "behind dev with code changes, merges clean (exit 1)"    "gh pr ready 4"
check deny  "behind dev, conflicts (exit 2)"                         "gh pr ready 9"
check deny  "stale head even with a review line for it"              "gh pr ready 1"
check allow "docs-only diff, behind dev (docs/tooling exemption)"    "gh pr ready 2"
check allow "non-ticket branch, behind dev"                          "gh pr ready 7"
check allow "--undo, behind dev"                                     "gh pr ready 4 --undo"
G switch -q t/T-4-tiny; G merge -q --no-edit dev; G push -q origin t/T-4-tiny; G switch -q dev
check allow "tiny diff after merging dev in"                         "gh pr ready 4"
G switch -q t/T-1-code; G merge -q --no-edit dev; G push -q origin t/T-1-code; G switch -q dev
check allow "base merged in after the line (patch-equivalent)"       "gh pr ready 1"
G switch -q t/T-9-conflict; G merge -q -X ours --no-edit dev; G push -q origin t/T-9-conflict; G switch -q dev
check allow "conflict resolved by merging dev in"                    "gh pr ready 9"

# The freshness check must not fail open: an unreachable or stalled origin denies.
good=$(G remote get-url origin)
G remote set-url origin "$tmp/missing.git"
check deny  "origin unreachable (a PR that would otherwise pass)"    "gh pr ready 4"
check allow "--undo does not need the network"                       "gh pr ready 4 --undo"
printf '#!/bin/sh\nexec sleep 8\n' > "$tmp/slowssh"; chmod +x "$tmp/slowssh"
G remote set-url origin ssh://example.invalid/repo.git
start=$SECONDS
GIT_SSH_COMMAND="$tmp/slowssh" AI_GATE_FETCH_SECS=1 check deny "origin stalls (fetch is cut off)" "gh pr ready 4"
[ $((SECONDS - start)) -lt 6 ] && echo "ok    cut off after $((SECONDS - start))s" || { echo "FAIL  stalled fetch took $((SECONDS - start))s"; fail=1; }
G remote set-url origin "$good"
check allow "origin back"                                            "gh pr ready 4"

# CLK-309. The fake gh above prints a hint on stderr before its JSON, as the real one does. Only the JSON on
# stdout may be read, and an answer the gate can't read denies: "not a ticket branch" must come from a real value.
reason() { jq -n --arg c "$1" --arg d "$repo" '{tool_name:"Bash",tool_input:{command:$c},cwd:$d}' | "$g" | jq -r '.hookSpecificOutput.permissionDecisionReason // "allowed"' 2>/dev/null; }
checkr() { local label=$1 cmd=$2 pat=$3 why; why=$(reason "$cmd"); [ -n "$why" ] || why=allowed
  if [[ "$why" =~ $pat ]]; then printf 'ok    %s\n' "$label"; else printf 'FAIL  %s (want %s): %s\n' "$label" "$pat" "${why:0:200}"; fail=1; fi; }
# raw <n> <stdout of gh pr view n> [exit code]
raw() { printf '%s' "$2" > "$tmp/prs/raw-$1"; echo "${3:-0}" > "$tmp/prs/rc-$1"; }
h=$(G rev-parse refs/heads/t/T-4-tiny); unread='without a usable headRefName, headRefOid and baseRefName'
raw 50 '';                                                     checkr "gh answers nothing"            "gh pr ready 50" "$unread"
raw 51 'not json';                                             checkr "gh answers non-JSON"           "gh pr ready 51" "$unread"
raw 52 '{}';                                                   checkr "gh answers without the fields" "gh pr ready 52" "$unread"
raw 53 "{\"headRefName\":5,\"headRefOid\":\"$h\",\"baseRefName\":\"dev\"}"; checkr "branch is not a string" "gh pr ready 53" "$unread"
raw 54 "{\"headRefName\":\"t/T-4-tiny\",\"headRefOid\":\"HEAD\",\"baseRefName\":\"dev\"}"; checkr "head is not a commit SHA" "gh pr ready 54" "$unread"
raw 55 "{\"headRefName\":\"t/T-4-tiny\",\"headRefOid\":\"$h\",\"baseRefName\":\"\"}"; checkr "base is empty" "gh pr ready 55" "$unread"
raw 56 "{\"headRefName\":\"main\",\"headRefOid\":\"$h\",\"baseRefName\":\"dev\"}
{\"headRefName\":\"t/T-4-tiny\",\"headRefOid\":\"$h\",\"baseRefName\":\"dev\"}"; checkr "two answers at once" "gh pr ready 56" "$unread"
raw 57 '' 1;                                                   checkr "gh fails: its stderr is the reason" "gh pr ready 57" 'cannot resolve PR 57: hint:'
rm "$tmp"/prs/raw-* "$tmp"/prs/rc-*

# A git read or ai-risk that fails is not "0 changed lines" or "risk normal".
mkdir -p "$tmp/shim"; realgit=$(command -v git)
printf '#!/bin/sh\nfor a in "$@"; do [ "$a" != --numstat ] || exit 128; done\nexec %s "$@"\n' "$realgit" > "$tmp/shim/git"; chmod +x "$tmp/shim/git"
PATH="$tmp/shim:$PATH" checkr "git diff --numstat fails"       "gh pr ready 1" 'cannot count the changed lines'
# The diff is graded at ready, whatever touches: said, and the reason names the file.
checkr "diff outside touches: hits the list: denied, file named" "gh pr ready 11" 'risk high without an approved plan.*db/x\.sql matches db/'
# ai-risk replaced by a stub: ready needs a verdict it can read.
cp -R "$(dirname "$g")" "$tmp/stub"; real_g=$g; g=$tmp/stub/ai-guard
stub() { printf '#!/bin/sh\n%s\n' "$1" > "$tmp/stub/ai-risk"; chmod +x "$tmp/stub/ai-risk"; }
stub 'exit 0';            checkr "ai-risk prints nothing"        "gh pr ready 4" 'cannot tell'
stub 'echo high; exit 1'; checkr "ai-risk says high and fails"   "gh pr ready 4" 'risk high without an approved plan'
g=$real_g
AI_REVIEW_MIN_LINES=lots checkr "a limit that is not a number"  "gh pr ready 1" 'AI_REVIEW_MIN_LINES'

# A batch's parts are not checked here but at the merge: it passes, and says so with the command to run, to the gate's caller and
# (through ai-guard's additionalContext) to the agent that ran the command.
G branch batch/1 dev; G push -q origin batch/1; echo batch/1 > "$tmp/prs/60"
out=$(cd "$repo" && "$(dirname "$g")/ai-review-gate" 60 2>&1); rc=$?
if [ $rc -eq 0 ] && [[ "$out" == *"batch/1 is a batch: its parts are NOT checked here but at the merge"*"/ai-batch-check $(G rev-parse batch/1)"* ]]; then echo "ok    batch: passes and says its parts were not checked"
else echo "FAIL  batch: passes and says its parts were not checked (exit $rc: $out)"; fail=1; fi
check allow "batch: ai-guard lets it through"                      "gh pr ready 60"
out=$(jq -n --arg d "$repo" '{tool_name:"Bash",tool_input:{command:"gh pr ready 60"},cwd:$d}' | "$g" | jq -r '.hookSpecificOutput.additionalContext // empty' 2>/dev/null)
if [[ "$out" == *"parts are NOT checked"* ]]; then echo "ok    batch: the agent is told through ai-guard"
else echo "FAIL  batch: the agent is told through ai-guard (got: $out)"; fail=1; fi
pr 41 t/T-41-big src/p41.ts:60; ticket T-41
checkr "hint on stderr, unreviewed ticket PR: judged as that ticket"  "gh pr ready 41" 'T-41 needs ravn-core:review-and-simplify'

# A letter after the number (CLK-276): its own ticket when there is one, else the ticket without it (ai_ticket_of). A
# branch like this was "not a ticket branch" before, so nothing in it was checked.
pr 42 t/T-41b-two src/p42.ts:60
checkr "lettered branch, only T-41 exists: T-41's review line is needed" "gh pr ready 42" 'T-41 needs ravn-core:review-and-simplify'
logline T-41 "$(sha12 t/T-41b-two) approve 0/0"; check allow "with the line in T-41"                "gh pr ready 42"
pr 43 t/T-42a-own src/p43.ts:60; ticket T-42; ticket T-42a
logline T-42 "$(sha12 t/T-42a-own) approve 0/0"; check deny  "T-42a exists: a line in T-42 does not count" "gh pr ready 43"
logline T-42a "$(sha12 t/T-42a-own) approve 0/0"; check allow "with the line in T-42a"              "gh pr ready 43"
pr 44 t/T-43a-none src/p44.ts:60
checkr "neither T-43a nor T-43 exists" "gh pr ready 44" 'no ticket T-43a'
pr 45 t/T-44b-plan src/p45.ts:5; ticket T-44 $'risk: high\n'; logline T-44 "$(sha12 t/T-44b-plan) approve 0/0"
checkr "lettered, T-44 is high risk without an approved plan" "gh pr ready 45" 'risk high without an approved plan'

# CI record: where the project records CI (<project>/.ai-setup/runs/ci-sha exists), the PR head needs an ok, clean record.
ci=$repo/p/.ai-setup/runs/ci-sha; mkdir -p "$ci"
h4=$(G rev-parse refs/heads/t/T-4-tiny); h1=$(G rev-parse refs/heads/t/T-1-code)
rec() { jq -n --arg s "$1" --argjson ok "$2" --argjson clean "$3" --arg e "${4:-$1}" \
  '{sha:$s,endSha:$e,branch:"b",clean:$clean,ok:$ok,stages:[{name:"typecheck",ok:true},{name:"test:unit",ok:$ok}]}' > "$ci/$1.json"; }
check deny  "no CI record for the head"                              "gh pr ready 4"
rec "$h1" true true
check deny  "a record for another commit does not count"            "gh pr ready 4"
rec "$h4" false true
check deny  "CI record not ok"                                       "gh pr ready 4"
rec "$h4" true false
check deny  "CI record ok but the tree was dirty"                    "gh pr ready 4"
rec "$h4" true null
check deny  "CI record that does not say the tree was clean"         "gh pr ready 4"
rec "$h4" true true "$h1"
check deny  "CI record whose HEAD moved during the run"              "gh pr ready 4"
printf 'not json' > "$ci/$h4.json"
check deny  "unreadable CI record"                                   "gh pr ready 4"
rec "$h4" true true
check allow "ok and clean CI record for the head"                    "gh pr ready 4"
check allow "--undo needs no CI record"                              "gh pr ready 2 --undo"
check allow "non-ticket branch needs no CI record"                   "gh pr ready 7"

# Command shapes: every form that runs `gh pr ready` is judged at hook time on the same two conditions
# (a fresh base, an ok CI record for the head), whatever surrounds it: a chain whose own freshness check
# fails, a subshell, env prefixes, a leading cd into another worktree or another repository.
reason() { jq -n --arg c "$1" --arg d "$repo" '{tool_name:"Bash",tool_input:{command:$c},cwd:$d}' | "$g" | jq -r '.hookSpecificOutput.permissionDecisionReason // "allowed"' 2>/dev/null; }
checkr() { local want=$1 label=$2 cmd=$3 pat=$4 why
  why=$(reason "$cmd"); [ -n "$why" ] || why=allowed
  if [ "$want" = allow ]; then if [ "$why" = allowed ]; then printf 'ok    allow %s\n' "$label"; else printf 'FAIL  deny  %s (want allow): %s\n' "$label" "$why"; fail=1; fi
  elif [[ "$why" =~ $pat ]]; then printf 'ok    deny  %s\n' "$label"
  else printf 'FAIL  %s (want deny matching %s): %s\n' "$label" "$pat" "$why"; fail=1; fi; }
mkdir -p "$ci"
G switch -q -c t/T-11-stale dev~1; lines src/s.ts 10; G add -A; G commit -qm stale; G push -q origin t/T-11-stale
G switch -q dev; echo t/T-11-stale > "$tmp/prs/11"; ticket T-11
G switch -q -c t/T-12-nociref dev; lines src/n.ts 10; G add -A; G commit -qm n; G push -q origin t/T-12-nociref
G switch -q dev; echo t/T-12-nociref > "$tmp/prs/12"; ticket T-12
G switch -q -c t/T-13-good dev; lines src/g.ts 10; G add -A; G commit -qm g; G push -q origin t/T-13-good
G switch -q dev; echo t/T-13-good > "$tmp/prs/13"; ticket T-13
rec "$(G rev-parse refs/heads/t/T-11-stale)" true true
rec "$(G rev-parse refs/heads/t/T-13-good)" true true
wt=$tmp/wt; G worktree add -q "$wt" t/T-13-good
fb='ai-fresh-base t/T-11-stale dev'
for shape in 'gh pr ready @@' "$fb; gh pr ready @@" "$fb && gh pr ready @@" "$fb || gh pr ready @@" \
  "false || gh pr ready @@" "($fb; gh pr ready @@)" "{ $fb; gh pr ready @@; }" "$fb; echo fresh=\$?; gh pr ready @@" \
  "if $fb; then gh pr ready @@; fi" "FOO=1 gh pr ready @@" "env GH_TOKEN=x gh pr ready @@" "GH_TOKEN=x FOO=1 gh pr ready @@ 2>&1 | tail -1" \
  "cd $repo && gh pr ready @@" "cd $wt && gh pr ready @@" "cd /tmp && cd $wt; gh pr ready @@" "(cd $wt && gh pr ready @@)" \
  "cd $wt && $fb; gh pr ready @@" "pushd $wt >/dev/null && gh pr ready @@" \
  "$fb; echo \"exit=\$?\"; gh pr ready @@" "$fb 2>&1 | tail -1; gh pr ready @@" "$fb; rc=\$?; gh pr ready @@" "$fb >/dev/null; gh pr ready @@ 2>&1 | tail -1" \
  'env -C "$SLOT" gh pr ready @@' "env -C '$wt' gh pr ready @@" 'timeout "10" gh pr ready @@' 'nice -n "5" gh pr ready @@' 'env -u "FOO" gh pr ready @@'; do
  par checkr deny "stale base, $shape" "${shape//@@/11}" 'behind origin/dev.*ai-fresh-base exit 1'
  par checkr deny "no CI record, $shape" "${shape//@@/12}" 'no CI record for'
  par checkr allow "fresh and recorded, $shape" "${shape//@@/13}" ''
done
par_done

# A leading cd into another repository: the PR number means that repository's PR, so the gate judges it there too.
other=$tmp/other; mkdir -p "$tmp/prs/other"
git init -q --bare "$tmp/origin2.git"; git init -q -b dev "$other"; git -C "$other" config user.email t@t; git -C "$other" config user.name t
git -C "$other" remote add origin "$tmp/origin2.git"; echo base > "$other/README.md"; git -C "$other" add -A; git -C "$other" commit -qm base; git -C "$other" push -q origin dev
git -C "$other" switch -q -c t/T-21-other; seq 10 > "$other/a.ts"; git -C "$other" add -A; git -C "$other" commit -qm x; git -C "$other" push -q origin t/T-21-other
git -C "$other" switch -q dev; mkdir -p "$other/src"; seq 3 > "$other/src/d.ts"; git -C "$other" add -A; git -C "$other" commit -qm "dev moves"; git -C "$other" push -q origin dev
echo t/T-21-other > "$tmp/prs/other/21"; ticket T-21; echo t/tooling-other > "$tmp/prs/21"; G branch t/tooling-other dev
checkr deny  "same PR number in another repo, stale there: cd <other> && ready 21" "cd $other && gh pr ready 21" 'behind origin/dev.*ai-fresh-base exit 1'
checkr deny  "same, in a subshell"                                  "(cd $other; gh pr ready 21)" 'behind origin/dev.*ai-fresh-base exit 1'
checkr deny  "same, after a freshness check that fails there"       "cd $other && ai-fresh-base t/T-21-other dev; gh pr ready 21" 'behind origin/dev.*ai-fresh-base exit 1'
for shape in "bash -c 'cd $other && gh pr ready 21'" "sh -c \"cd $other; gh pr ready 21\"" "bash -lc 'cd \"$other\" && gh pr ready 21'" \
  "if cd $other; then gh pr ready 21; fi" "if cd $other && ai-fresh-base t/T-21-other dev; then gh pr ready 21; fi" "eval cd $other; gh pr ready 21" \
  "env -C $other gh pr ready 21" "env --chdir=$other gh pr ready 21" "env --chdir $other gh pr ready 21" "env -u FOO -C $other gh pr ready 21" \
  "timeout 30 env -C $other gh pr ready 21" \
  "cd $other || exit 1; gh pr ready 21" "pushd \"$other\" >/dev/null && gh pr ready 21" "cd .. && cd other && gh pr ready 21" \
  "while cd $other; do gh pr ready 21; break; done" "time cd $other; gh pr ready 21" "{ cd $other; gh pr ready 21; }" \
  "cd -P $other && gh pr ready 21" "cd -L -- $other && gh pr ready 21" "cd -P \"$other\" && gh pr ready 21" "cd -e -P $other; gh pr ready 21" \
  "pushd -- $other >/dev/null && gh pr ready 21" "env -C \"$other\" gh pr ready 21" "env -C '$other' gh pr ready 21" "timeout \"10\" env -C $other gh pr ready 21"; do
  par checkr deny "other repo through a directory change: $shape" "$shape" 'behind origin/dev.*ai-fresh-base exit 1'
done
par_done
checkr allow "env -C into this repo is judged here"                 "env -C $repo gh pr ready 13" ''
checkr allow "env -C with a non-literal target judges the hook cwd" 'env -C "$SLOT" gh pr ready 13' ''
checkr allow "bash -c cd into this repo"                            "bash -c 'cd $repo && gh pr ready 13'" ''
checkr allow "no cd: PR 21 in this repo is not a ticket branch"     "gh pr ready 21" ''
checkr allow "cd with a non-literal target judges the hook cwd"      'cd "$SLOT" && gh pr ready 13' ''
checkr deny  "cd with a non-literal target still gates"              'cd "$SLOT" && gh pr ready 11' 'behind origin/dev'
checkr allow "cd after the ready command does not widen the gate"    "gh pr ready 13; cd /tmp" ''
G worktree remove --force "$wt"
rm -rf "$ci"
check allow "project without a CI record folder (not recorded)"      "gh pr ready 4"

# dev's list is fetched even when the PR goes elsewhere: an entry added on dev since the last fetch counts.
check allow "PR into main, harmless under the list last fetched"     "gh pr ready 14"
git clone -q -b dev "$tmp/origin.git" "$tmp/dev-clone"
echo '{"riskPaths":["db/","late/"]}' > "$tmp/dev-clone/p/.ai-setup/config.json"
git -C "$tmp/dev-clone" -c user.email=t@t -c user.name=t commit -qam later; git -C "$tmp/dev-clone" push -q origin dev
checkr deny "PR into main: the gate fetches dev's new entry"        "gh pr ready 14" 'late/x\.ts matches late/'
exit $fail
