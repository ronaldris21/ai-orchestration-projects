#!/usr/bin/env bash
# ai-guard on `gh pr ready`: a qualifying ticket diff needs a review-and-simplify line for the PR head.
# Builds a throwaway repo, tickets and a fake `gh`, then feeds ai-guard hook JSON.
set -uo pipefail
g=${1:-$(cd "$(dirname "$0")/.." && pwd)/bin/ai-guard}
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
repo=$tmp/repo tickets=$tmp/p/.ai-setup/tickets
mkdir -p "$tmp/bin" "$tmp/prs" "$tickets"
echo '{"riskPaths":["db/"]}' > "$tmp/p/.ai-setup/config.json"
cat > "$tmp/bin/gh" <<'EOF'
#!/usr/bin/env bash
# The real gh writes hints to stderr in agent sessions, before its JSON.
echo "hint: if you need to wait for this pull request, run gh event listen" >&2
[ ! -f "$FAKE_PRS/raw-$3" ] || { cat "$FAKE_PRS/raw-$3"; exit "$(cat "$FAKE_PRS/rc-$3")"; }
[ ! -f "$FAKE_PRS/garbage" ] || { echo "not json"; exit 0; }
[ "$1 $2" = "pr view" ] && [ -f "$FAKE_PRS/$3" ] || { echo "no pull requests found" >&2; exit 1; }
b=$(cat "$FAKE_PRS/$3")
jq -n --arg b "$b" --arg o "$(git rev-parse "refs/heads/$b")" --argjson n "$3" '{number:$n,headRefName:$b,headRefOid:$o,baseRefName:"dev"}'
EOF
chmod +x "$tmp/bin/gh"
export PATH="$tmp/bin:$PATH" FAKE_PRS="$tmp/prs" AI_SETUP_TICKETS="$tickets"
G() { git -C "$repo" "$@"; }
git init -q --bare "$tmp/origin.git"
git init -q -b dev "$repo"; G config user.email t@t; G config user.name t; G remote add origin "$tmp/origin.git"
echo base > "$repo/README.md"; G add -A; G commit -qm base; G push -q origin dev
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
cp "$tmp/p/.ai-setup/config.json" "$tmp/config.bak"; echo '{' > "$tmp/p/.ai-setup/config.json"
checkr "ai-risk cannot answer"                                  "gh pr ready 4" 'ai-risk|cannot tell'
cp "$tmp/config.bak" "$tmp/p/.ai-setup/config.json"
AI_REVIEW_MIN_LINES=lots checkr "a limit that is not a number"  "gh pr ready 1" 'AI_REVIEW_MIN_LINES'

# A batch branch is checked by its parts: every ticket branch merged into it needs its own review evidence.
# batch <n> <name> <part>...: merge the parts into batch/<name> from dev, as PR <n>.
push() { G push -q origin "$1"; }
batch() { local n=$1 b=batch/$2 p; shift 2; G switch -q -c "$b" dev
  for p in "$@"; do G merge -q --no-ff --no-edit "$p" >/dev/null; done; push "$b"; echo "$b" > "$tmp/prs/$n"; G switch -q dev; }
# part <branch> <from> <file:lines>...
part() { local b=$1 from=$2 f; shift 2; G switch -q -c "$b" "$from"
  for f in "$@"; do lines "${f%%:*}" "${f##*:}"; done; G add -A; G commit -qm "$b"; push "$b"; G switch -q dev; }
part t/T-41-big dev src/p41.ts:60;            ticket T-41
part t/T-42-small dev src/p42.ts:5;           ticket T-42
part t/T-43-parent dev src/p43.ts:60;         ticket T-43
part t/T-44-child t/T-43-parent src/p44.ts:5; ticket T-44
part t/T-45-risky dev db/p45.sql:5;           ticket T-45 $'risk: high\n'
part t/T-46-moves dev src/p46.ts:5;           ticket T-46
part t/tooling-part dev src/p47.ts:60
echo t/T-41-big > "$tmp/prs/60"
checkr "hint on stderr, unreviewed ticket PR: judged as that ticket"  "gh pr ready 60" 'T-41 needs ravn-core:review-and-simplify'
batch 61 ok t/T-41-big t/T-42-small
checkr "batch: a part that needs a review has none"            "gh pr ready 61" 'T-41 needs ravn-core:review-and-simplify'
logline T-41 "$(sha12 t/T-41-big) approve 0/0"
check allow "batch: every part has what it needs"              "gh pr ready 61"
G switch -q -c batch/extra batch/ok; lines src/direct.ts 3; G add -A; G commit -qm direct; push batch/extra; G switch -q dev; echo batch/extra > "$tmp/prs/62"
checkr "batch: a commit that is not a merged part"             "gh pr ready 62" 'not a two-parent merge'
G switch -q -c batch/edited dev; G merge -q --no-ff --no-commit t/T-42-small >/dev/null; lines src/sneaked.ts 3; G add -A; G commit -qm merge; push batch/edited; G switch -q dev; echo batch/edited > "$tmp/prs/63"
checkr "batch: a merge that carries its own change"            "gh pr ready 63" 'src/sneaked\.ts'
batch 64 moved t/T-46-moves; G switch -q t/T-46-moves; lines src/p46.ts 6; G commit -qam more; push t/T-46-moves; G switch -q dev
checkr "batch: a part no branch points at any more"            "gh pr ready 64" 'no ticket branch is at'
batch 65 tooling t/tooling-part
checkr "batch: a part that is not a ticket branch"             "gh pr ready 65" 'no ticket branch is at'
G branch batch/empty dev; push batch/empty; echo batch/empty > "$tmp/prs/66"
checkr "batch: no parts at all"                                "gh pr ready 66" 'no merged part'
batch 67 childonly t/T-44-child
checkr "batch: a stacked child brings its unreviewed parent"   "gh pr ready 67" 'T-43 needs ravn-core:review-and-simplify'
batch 68 stack t/T-43-parent t/T-44-child
logline T-43 "$(sha12 t/T-43-parent) approve 0/0"
check allow "batch: stacked child is measured on its own diff" "gh pr ready 68"
batch 69 risky t/T-45-risky
checkr "batch: a risk-high part without an approved plan"      "gh pr ready 69" 'T-45 is risk high without an approved plan'
batch 70 noticket t/T-42-small; rm "$tickets/T-42-x.md"
checkr "batch: a part with no ticket file"                     "gh pr ready 70" 'no ticket T-42'
ticket T-42
mkdir -p "$tmp/p/.ai-setup/runs/ci-sha"
checkr "batch: the batch head needs its own CI record"         "gh pr ready 61" 'no CI record for'
jq -n --arg s "$(G rev-parse refs/heads/batch/ok)" '{sha:$s,endSha:$s,clean:true,ok:true,stages:[]}' > "$tmp/p/.ai-setup/runs/ci-sha/$(G rev-parse refs/heads/batch/ok).json"
check allow "batch: with a CI record for its head"             "gh pr ready 61"
rm -rf "$tmp/p/.ai-setup/runs/ci-sha"
lines src/later.ts 3; G add -A; G commit -qm "dev moves again"; push dev
checkr "batch: behind dev with code changes"                   "gh pr ready 61" 'behind origin/dev'
G switch -q batch/ok; G merge -q --no-ff --no-edit dev; push batch/ok; G switch -q dev
check allow "batch: dev merged in again, cleanly"              "gh pr ready 61"
G switch -q t/T-4-tiny; G merge -q --no-edit dev; push t/T-4-tiny; G switch -q dev

# CI record: where the project records CI (<project>/.ai-setup/runs/ci-sha exists), the PR head needs an ok, clean record.
ci=$tmp/p/.ai-setup/runs/ci-sha; mkdir -p "$ci"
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
rm -rf "$ci"
check allow "project without a CI record folder (not recorded)"      "gh pr ready 4"
exit $fail
