#!/usr/bin/env bash
# Expected: write cases allow, read/print cases deny.
g=${1:-$(cd "$(dirname "$0")/.." && pwd)/bin/ai-guard}
# The merge budget's real number (CLK-276): gh stalls 62 s, longer than the hook's limit, and a variable tries to raise the
# budget. Started here and collected at the end, so the suite doesn't wait for it on its own.
slow=$(mktemp -d); git init -q "$slow"; mkdir -p "$slow/.ai-setup" "$slow/.bin"; echo '{}' > "$slow/.ai-setup/config.json"
printf '#!/bin/sh\nsleep 62\necho "{\\"headRefOid\\":\\"%040d\\",\\"headRefName\\":\\"t/D-1-x\\"}"\n' 1 > "$slow/.bin/gh"; chmod +x "$slow/.bin/gh"
{ s0=$(date +%s)
  d=$(jq -n --arg d "$slow" '{tool_name:"Bash",tool_input:{command:"gh pr merge 1 --merge"},cwd:$d}' |
    env -u AI_SETUP_TICKETS -u AI_SETUP_CI_RECORDS -u AI_SETUP_PROJECT AI_GUARD_MERGE_SECS=600 SECONDS=-600 PATH="$slow/.bin:$PATH" "$g" |
    jq -r '.hookSpecificOutput.permissionDecision // "allow"')
  echo "${d:-allow} $(($(date +%s) - s0))" > "$slow/result"; } &
slow_pid=$!
t() { jq -n --arg c "$1" '{tool_name:"Bash",tool_input:{command:$c}}' | "$g" | jq -r '.hookSpecificOutput.permissionDecision // "allow"' 2>/dev/null; }
r() { jq -n --arg p "$1" '{tool_name:"Read",tool_input:{file_path:$p}}' | "$g" | jq -r '.hookSpecificOutput.permissionDecision // "allow"' 2>/dev/null; }
E=".env"
fail=0
# run-all: first
. "$(dirname "$0")/_par.sh"   # rows that don't depend on each other run side by side (par, then par_done)
row_env() { local want=$1 cmd=$2 got mark
  got=$(t "${cmd//ENV/$E}"); mark=ok; [ "$got" = "${want:-allow}" ] || [ "$want" = allow -a -z "$got" ] || mark=FAIL
  [ -z "$got" ] && got=allow; [ "$got" = "$want" ] && mark=ok || mark=FAIL
  printf '%-5s %-6s %s\n' "$mark" "$got" "${cmd//ENV/$E}"
}
while IFS='|' read -r want cmd; do par row_env "$want" "$cmd"; done <<'EOF'
allow|cat > ENV.zzprobe <<X
allow|echo X=1 >> ENV.dev
allow|cp ENV.example ENV.dev
allow|set -a; . ./ENV.dev; set +a; pnpm run pipeline ci
deny|cat ENV.dev
deny|cat ENV.dev > /tmp/x
deny|grep KEY ENV.jira
deny|head -3 projects/x/ENV.production
allow|rm ENV.dev; git log | tail -3
allow|for f in ENV.a ENV.b; do [ -L "$f" ] && rm "$f"; done && git status | head
deny|cd x && cat ENV.dev
deny|ls; cat ENV.dev | tail -1
deny|grep KEY < ENV.dev
deny|docker compose -f infra/docker-compose.yml config
deny|cd infra && docker compose -p x config --services
deny|docker-compose config
allow|docker compose -f infra/docker-compose.yml ps
allow|docker compose --config-dir x ps
allow|git config user.name
EOF
par_done
printf '%-5s %-6s %s\n' "$([ "$(r /x/$E.dev)" = deny ] && echo ok || echo FAIL)" "read" "$E.dev"
printf '%-5s %-6s %s\n' "$([ -z "$(r /x/$E.example)" ] && echo ok || echo FAIL)" "read" "$E.example"

# Sprint mode is the owner's to arm: the sprint skill's args, the shell routes and the state file.
# Every row only asks the guard for its decision. Nothing here runs ai-sprint or writes a state file.
dec() { local out rc; out=$("$g" 2>/dev/null); rc=$?; [ $rc -ne 2 ] || { echo deny; return; }
  out=$(jq -r '.hookSpecificOutput.permissionDecision // "allow"' <<<"$out" 2>/dev/null); echo "${out:-allow}"; }
sprow() { # <want> <label> <hook input>; never at the end of a pipe, where fail=1 would be lost in a subshell
  local got mark=ok; got=$(dec <<<"$3"); [ "$got" = "$1" ] || { mark=FAIL; fail=1; }
  printf '%-5s %-6s sprint: %s\n' "$mark" "$got" "${2//$'\n'/ ⏎ }"; }
while IFS='|' read -r want skill args; do
  sprow "$want" "Skill $skill $args" "$(jq -n --arg s "$skill" --argjson a "$args" '{tool_name:"Skill",tool_input:({skill:$s} + if $a == null then {} else {args:$a} end)}')"
done <<'EOF'
allow|sprint|null
allow|sprint|""
allow|sprint|"status"
allow|ai-setup:sprint|"off"
allow|ai-setup:orchestrate|"on 8"
allow|sprinter|"on 8"
allow|ravn-core:why|"the sprint on Friday"
deny|sprint|"on 8"
deny|ai-setup:sprint|"on 8 --until 2999-01-01"
deny|AI-Setup:SPRINT|"ON 8"
deny|/sprint|"on 8"
deny|sprint |"on 8"
deny|sprint|"  on 8"
deny|sprint|" off "
deny|sprint|"OFF"
deny|sprint|"check"
deny|sprint|"off; ai-sprint on 8"
deny|sprint|"status\non 8"
deny|sprint|"$(echo on) 8"
deny|sprint|8
EOF
sprow deny "Skill with no skill name" '{"tool_name":"Skill","tool_input":{}}'
sprow deny "input cut short" '{"tool_name":"Skill","tool_input":{'
sprow deny "a cut short command that arms" '{"tool_name":"Bash","tool_input":{"command":"ai-sprint on 8"'
sprow deny "a command that is not a string" '{"tool_name":"Bash","tool_input":{"command":["ai-sprint","on","8"]}}'
want="" cmd=""
spflush() { [ -z "$want" ] || sprow "$want" "$cmd" "$(jq -n --arg c "$cmd" '{tool_name:"Bash",tool_input:{command:$c}}')"; }
while IFS= read -r line; do
  case $line in
    @allow|@deny) spflush; want=${line#@}; cmd="" ;;
    '# '*) ;;
    *) cmd+="${cmd:+$'\n'}$line" ;;
  esac
done <<'EOF'
@deny
ai-sprint on 8 --until 2999-01-01
@deny
"$AI_SETUP_ROOT/bin/ai-sprint" on 8
@deny
node '/x y/ai-setup/bin/ai-sprint'   on 8
@deny
AI-Sprint    ON 8
@deny
ai-sprint	on
@deny
ai-sprint \
on 8
@deny
'ai-sprint' 'o'n 8
@deny
bash -c 'ai-sprint on 8'
@deny
cd x && ai-sprint on; true
@deny
claude -p "/ai-setup:sprint on 8"
@deny
claude -p "/sprint on 8"
@deny
ai-sprint $MODE 8
@deny
ai-sprint `echo on` 8
@deny
echo '{}' > .ai-setup/.state/sprint.json
@deny
echo '{}' >| "$d/.ai-setup/.state/sprint.json"
@deny
echo '{}' >& .ai-setup/.state/Sprint.JSON
@deny
cp /tmp/x .ai-setup/.state/sprint.json
@deny
echo '{}' | tee .ai-setup/.state/sprint.json
@deny
cd .ai-setup/.state && echo '{}' > sprint.json
@deny
rm .ai-setup/.state/sprint.json
@deny
rm \
  .ai-setup/.state/sprint.json
@deny
rm -rf .ai-setup/.state
@deny
rm -rf .ai-setup/.state/ && echo gone
@deny
mv .ai-setup/.state/* /tmp/
@allow
ai-sprint
@allow
ai-sprint off
@allow
"$AI_SETUP_ROOT/bin/ai-sprint" status
@allow
ai-sprint check && ai-sprint cap CLK-1
@allow
node --check ai-setup/bin/ai-sprint
@allow
node ai-setup/tests/ai-sprint-cases.cjs
@allow
cat .ai-setup/.state/sprint.json 2>/dev/null
@allow
echo 1 > .ai-setup/.state/ci-slots/x
@allow
rm -rf .ai-setup/.state/ci-slots
@allow
echo 2 > .ai-setup/.state/max-builders
# naming the script before a variable is not arming it
@allow
grep -rn ai-sprint $AI_SETUP_TICKETS
@allow
grep -rn "ai-sprint" "$AI_SETUP_ROOT"
@allow
diff "$A/bin/ai-sprint" "$B/bin/ai-sprint"
@allow
cp "$W/bin/ai-sprint" "$TMP/"
@allow
git diff $B -- ai-setup/bin/ai-sprint $X
@allow
git log -- ai-setup/skills/sprint $X
@allow
git commit -m "fix: ai-sprint `cap` prints the lower one"
@allow
diff "${A}/bin/ai-sprint" "${B}/bin/ai-sprint"
@allow
cp "${AI_SETUP_ROOT}/bin/ai-sprint" "$TMP/"
# the script as the command word, with a subcommand the guard cannot read
@deny
"${AI_SETUP_ROOT}/bin/ai-sprint" $MODE 8
@deny
bash -c 'ai-sprint $MODE 8'
@deny
X=1 node ai-setup/bin/ai-sprint $MODE 8
@deny
true; ai-sprint $MODE 8
@deny
{ ai-sprint $MODE 8; }
@deny
if true; then ai-sprint $MODE 8; fi
@deny
for n in 8; do ai-sprint $MODE $n; done
@deny
claude -p "/ai-setup:sprint $ARGS"
# the wrappers lg_tamper already knows may stand before the script
@deny
M=on; eval "ai-sprint $M 8 --until 2999-01-01"
@deny
timeout 60 ai-sprint $MODE 8
@deny
while ai-sprint $MODE 8; do break; done
@deny
! ai-sprint $MODE 8
@deny
echo 8 | xargs ai-sprint $MODE
@deny
X1=1 ai-sprint $MODE 8
@deny
/usr/bin/env node ai-setup/bin/ai-sprint $MODE 8
@deny
timeout 600 claude -p "/ai-setup:sprint $ARGS"
# a wrapper before another command does not make the script its command word
@allow
timeout 5 grep -rn ai-sprint $AI_SETUP_TICKETS
@allow
if grep -q ai-sprint $f; then echo yes; fi
@allow
ls $D | xargs grep -l ai-sprint $E
# `on <n> --until` is refused wherever it stands: --until is mandatory
@deny
S=ai-setup/bin/ai-sprint; "$S" on 8 --until 2999-01-01
@deny
echo on 8 --until 2999-01-01 | xargs ai-sprint
@deny
ai-sprint 2>&1 on 8 --until 2999-01-01
@allow
ls ai-setup/skills/sprint && git log --oneline t/CLK-248-sprint-mode
EOF
spflush
# The accepted gap, pinned so nobody reads the rows above as more than they are: a script that writes the file passes.
sprow allow "known gap: a script can still arm it" '{"tool_name":"Bash","tool_input":{"command":"python3 arm.py"}}'
while IFS='|' read -r want tool path; do
  sprow "$want" "$tool $path" "$(jq -n --arg t "$tool" --arg p "$path" '{tool_name:$t,tool_input:(if $t == "NotebookEdit" then {notebook_path:$p} else {file_path:$p, content:"{}"} end)}')"
done <<'EOF'
deny|Write|/x/.ai-setup/.state/sprint.json
deny|Edit|/x/.ai-setup/.state/sprint.json
deny|NotebookEdit|/x/.ai-setup/.state/sprint.json
deny|Write|/x/.AI-SETUP/.state/./Sprint.json
allow|Read|/x/.ai-setup/.state/sprint.json
allow|Write|/x/.ai-setup/.state/ci-slots
allow|Write|/x/docs/sprint.json
EOF
if jq -e '.hooks.PreToolUse[] | select(any(.hooks[]; .command | contains("ai-guard"))) | .matcher | split("|") | index("Skill")' \
  "$(dirname "$g")/../hooks/hooks.json" >/dev/null; then m=ok; else m=FAIL; fail=1; fi
printf '%-5s %-6s sprint: %s\n' "$m" hooks "hooks.json sends Skill calls to ai-guard"

# `gh pr ready` stays denied wherever the text starts a command, and prose that starts a line with
# it (a heredoc body) is denied too: write such text with the Write tool, not a heredoc.
# The stub gh logs its arguments and fails every lookup except PRs 84 and 85 (ticket branches) and 90 (not one), so a command the guard takes for a real
# `gh pr ready` is denied by the review gate without a network call.
# Each case below is a line "@allow" or "@deny" followed by the command (may span lines).
stub=$(mktemp -d); trap 'rm -rf "$stub"' EXIT
cat > "$stub/gh" <<STUB
#!/usr/bin/env bash
echo "\$*" >> "$stub/log"
# The real gh writes hints to stderr in agent sessions, before its output.
echo "hint: if you need to wait for this pull request, run gh event listen" >&2
if [ "\$1 \$2" = "pr view" ]; then
  case \$3 in 84) echo t/CLK-84-x; exit 0 ;; 85) echo t/CLK-85-y; exit 0 ;; 90) echo t/tooling-thing; exit 0 ;; esac
fi
echo "no pull requests found" >&2
exit 1
STUB
chmod +x "$stub/gh"
PATH="$stub:$PATH"
want="" cmd=""
row_case() { local want=$1 cmd=$2 got mark
  got=$(t "$cmd"); [ -z "$got" ] && got=allow
  [ "$got" = "$want" ] && mark=ok || mark=FAIL
  printf '%-5s %-6s %s\n' "$mark" "$got" "${cmd//$'\n'/ ⏎ }"
}
flush() { [ -n "$want" ] || return 0; par row_case "$want" "$cmd"; }
while IFS= read -r line; do
  case $line in
    @allow|@deny) flush; want=${line#@}; cmd="" ;;
    *) cmd+="${cmd:+$'\n'}$line" ;;
  esac
done <<'CASES'
@allow
cat > body.md <<'EOF'
run gh pr ready 5 when CI is green
EOF
@allow
cat > body.md <<EOF
run gh pr ready 5 when CI is green
EOF
@deny
gh pr create --title t --body-file - <<'EOF'
then gh pr ready
EOF
@allow
git commit -m "$(cat <<'EOF'
notes: gh pr ready is gated
EOF
)"
@allow
echo 'gh pr ready 5'
@allow
echo "gh pr ready 5"
@allow
echo 'say "hi" then gh pr ready'
@allow
git commit -m "mention gh pr ready here"
@allow
gh pr create --body "when green: gh pr ready 5; then merge"
@allow
grep -rn "gh pr ready" ai-setup
@allow
echo hi # gh pr ready 5
@allow
# gh pr ready 5
ls
@allow
echo "$HOME" # gh pr ready
@allow
gh pr view 5
@allow
gh pr list --search ready
@allow
echo $#
@deny
gh pr ready
@deny
gh pr ready 5
@deny
gh  pr   ready   5
@deny
ls; gh pr ready 5
@deny
ls && gh pr ready 5
@deny
false || gh pr ready 5
@deny
ls & gh pr ready 5
@deny
echo x | gh pr ready 5
@deny
gh pr ready 5 | tee out
@deny
(gh pr ready 5)
@deny
echo $(gh pr ready 5)
@deny
echo "$(gh pr ready 5)"
@deny
echo "${x:-$(gh pr ready 5)}"
@deny
cat <(gh pr ready 5)
@deny
bash -c 'echo hi; gh pr ready 5'
@deny
bash <<'EOF'
gh pr ready 5
EOF
@deny
cat <<EOF | sh
gh pr ready 5
EOF
@deny
cat <<EOF
$(gh pr ready 5)
EOF
@deny
echo a
gh pr ready 5
@deny
cat <<'EOF'
x
EOF
gh pr ready 5
@deny
git commit -m "$(cat <<'EOF'
msg
EOF
)" && gh pr ready 5
@deny
echo $(cat <<'EOF'
msg
EOF
); gh pr ready 5
@deny
gh pr ready 5 # note
@deny
gh pr ready 5 > /tmp/out 2>&1
@deny
echo 'it'"'"'s' && gh pr ready 5
@deny
echo "a" ; gh pr ready "$PR"
@deny
echo "$(echo $((1+2)) "x"; gh pr ready 5)"
@deny
echo "$( (cd /tmp; ls) "x"; gh pr ready 5)"
@deny
echo "$(case x in a) echo "y";; esac; gh pr ready 5)"
@allow
echo "$(echo $((1+2)) "x"; echo gh pr ready 5)"
@allow
echo "$(case x in a) echo "gh pr ready 5";; esac)"

@deny
echo ${x#'}'}; gh pr ready 5
# '
@deny
echo "${x:-"}"}"; gh pr ready 5
# "
@deny
((y=1<<2))
gh pr ready 5
@deny
for ((i=0; i<1<<2; i++)); do :; done
gh pr ready 5
@deny
cat > /tmp/r.sh <<'EOF'
gh pr ready 5
EOF
bash /tmp/r.sh
@deny
gh pr ready "1${N}"
@deny
gh pr ready 1"$(echo 2)"
@deny
gh pr ready 5 --undo; gh pr ready 6
@deny
gh pr ready 5 --undo && gh pr ready 6
@deny
gh pr ready 5 2>/dev/null
@deny
gh -R o/r pr ready 5
@deny
gh --repo o/r pr ready 5
@deny
gh --repo=o/r pr ready 5
@deny
gh pr ready -R o/r 5
@deny
gh pr ready 5 --repo o/r
@allow
gh pr ready 5 --undo
@allow
gh -R o/r pr ready 5 --undo
@allow
gh -R o/r pr view 5
@deny
gh pr edit 84 --body-file /tmp/pr-body.md
@deny
gh pr edit 84 -F /tmp/pr-body-CLK-85.md
@deny
gh pr edit 84 --body-file=/tmp/pr-body.md
@deny
gh pr edit 84 --body-file "/tmp/pr-body.md"
@deny
gh pr edit 84 --body-file /tmp/CLK-841.md
@deny
cd x && gh pr edit 84 --body-file /tmp/pr-body.md
@deny
gh --repo o/r pr edit 84 --body-file /tmp/pr-body.md
@deny
gh pr edit 99 --body-file /tmp/pr-body-CLK-99.md
@deny
gh pr edit "$PR" --body-file /tmp/pr-body-CLK-84.md
@allow
gh pr edit 84 --body-file /tmp/scratch/pr-body-CLK-84.md
@allow
gh pr edit 84 -F pr-CLK-84-body.md
@allow
gh pr edit 84 --body-file=/tmp/clk-84.md
@allow
gh pr edit 84 --body-file /tmp/CLK-84/pr-body.md
@deny
gh pr edit 84 --body-file /tmp/CLK-85/pr-body.md
@allow
gh pr edit 84 --body-file -
@allow
gh pr edit 84 --body "text" --title "t"
@allow
gh pr edit 90 --body-file /tmp/pr-body.md
@allow
gh pr edit 84 --add-label type:feature --base dev
@allow
gh pr edit https://github.com/o/r/pull/84 --add-label x
@allow
gh pr edit "$PR" --add-label x
@deny
gh pr edit
@deny
gh pr edit --add-label x
@deny
gh pr edit --body-file /tmp/pr-body-CLK-84.md
@deny
gh pr edit --title "new" --add-reviewer bob
@deny
gh pr edit t/CLK-84-x --title x
@deny
ls && gh pr edit --base dev
@allow
echo 'gh pr edit'
@allow
git commit -m "then gh pr edit later"
@allow
gh pr create --head t/CLK-84-x --body-file /tmp/pr-body-CLK-84.md --title t
@allow
gh pr create --head=t/CLK-84-x -F /tmp/pr-body-CLK-84.md
@allow
gh pr create --head t/CLK-84-x --body-file -
@allow
gh pr create --head t/CLK-84-x --body "text"
@allow
gh pr create --head t/tooling-thing --body-file /tmp/pr-body.md
@deny
gh pr create --head t/CLK-84-x --body-file /tmp/pr-body.md --title t
@deny
gh pr create --title t -F /tmp/pr-body-CLK-85.md --head t/CLK-84-x
@deny
gh pr create -H t/CLK-84-x --body-file /tmp/pr-body.md
@deny
gh pr create --head fork:t/CLK-84-x --body-file /tmp/pr-body.md
@deny
gh pr create --draft --base dev --head t/CLK-84-x --body-file "/tmp/pr-body.md" --label type:feature
@deny
ai-fresh-base t/CLK-84-x dev; echo fresh=$?; gh pr ready 5
@deny
cd /x && ai-fresh-base t/CLK-84-x dev; echo fresh=$?; gh pr ready 5 2>&1 | tail -1
@deny
if ai-fresh-base t/CLK-84-x dev; then gh pr ready 5; fi
@deny
ai-fresh-base t/CLK-84-x dev
if [ $? -eq 0 ]; then
  gh pr ready 5
fi
@deny
ai-fresh-base t/CLK-84-x dev; if [ $? -ne 0 ]; then echo stale; else gh pr ready 5; fi
@deny
while true; do gh pr ready 5; break; done
@deny
until ai-fresh-base t/CLK-84-x dev; do sleep 1; done; gh pr ready 5
@deny
! gh pr ready 5
@deny
{ gh pr ready 5; }
@deny
time gh pr ready 5
@deny
command gh pr ready 5
@deny
exec gh pr ready 5
@deny
env GH_TOKEN=x gh pr ready 5
@deny
FOO=1 gh pr ready 5
@deny
cd x; FOO=1 BAR=2 gh pr ready 5
@deny
nohup gh pr ready 5 &
@deny
sudo gh pr ready 5
@deny
echo 84 | xargs -n1 gh pr ready
@deny
/usr/local/bin/gh pr ready 5
@deny
cd x && /opt/homebrew/bin/gh pr ready 5
@deny
\gh pr ready 5
@deny
bash -c "gh pr ready 5"
@deny
sh -c 'gh pr ready 5'
@deny
zsh -lc "gh pr ready 5"
@deny
eval "gh pr ready 5"
@deny
echo `gh pr ready 5`
@deny
ai-fresh-base t/CLK-84-x dev && time gh -R o/r pr ready 5
@deny
if gh pr ready 5; then echo done; fi
@deny
if ! gh pr ready 5; then echo failed; fi
@deny
while ! gh pr ready 5; do sleep 1; done
@deny
until gh pr ready 5; do sleep 1; done
@deny
ai-fresh-base t/CLK-84-x dev
if [ $? -eq 0 ]
then gh pr ready 5
fi
@deny
for i in 1 2
do gh pr ready 5
done
@deny
if [ -z "$X" ]; then :
else gh pr ready 5
fi
@deny
GH_TOKEN="$(gh auth token)" gh pr ready 5
@deny
FOO='x y' gh pr ready 5
@deny
env FOO="a b" gh pr ready 5
@deny
FOO=$(gh auth token) gh pr ready 5
@deny
cd x && A="1 2" B='3 4' gh pr ready 5
@allow
FOO='x y' gh pr view 5
@allow
GH_TOKEN="$(gh auth token)" gh pr list
@allow
echo "then gh pr ready 84"
@allow
echo if gh pr ready 84
@allow
git commit -m "fix: time gh pr ready 84 gate"
@allow
cat ai-setup/bin/ai-guard | grep "then gh pr ready"
@allow
ls /usr/local/bin/gh
@allow
env | grep pr
@allow
gh pr view 84 --json state
@allow
FOO=1 gh pr view 84
@allow
time gh pr list
@allow
bash -c "gh pr view 84"
@deny
"gh" pr ready 5
@deny
'gh' pr 'ready' 5
@deny
gh "pr" ready 5
@deny
gh pr "ready" 5
@deny
cd x && "gh" pr "ready" 5
@deny
$GH pr ready 5
@deny
${GH:-gh} pr ready 5
@deny
g=gh; $g pr ready 5
@deny
cd x && "$GH" pr ready 5
@deny
timeout 10 gh pr ready 5
@deny
nice -n 5 gh pr ready 5
@deny
env -C /tmp gh pr ready 5
@deny
env -u FOO gh pr ready 5
@deny
env --chdir=/tmp gh pr ready 5
@deny
stdbuf -o0 gh pr ready 5
@deny
ai-fresh-base t/CLK-84-x dev || timeout 30 gh pr ready 5
@deny
gh api graphql -f query='mutation { markPullRequestReadyForReview(input: {pullRequestId: "x"}) { clientMutationId } }'
@deny
ai-fresh-base t/CLK-84-x dev; gh api graphql -f query="mutation{markPullRequestReadyForReview(input:{pullRequestId:\"x\"}){clientMutationId}}"
@deny
env -C "$SLOT" gh pr ready 5
@deny
env -C $SLOT gh pr ready 5
@deny
env -C "/tmp" gh pr ready 5
@deny
env -C '/tmp' gh pr ready 5
@deny
env -u "FOO" gh pr ready 5
@deny
env --chdir "$SLOT" gh pr ready 5
@deny
env --chdir='/tmp' gh pr ready 5
@deny
timeout "10" gh pr ready 5
@deny
timeout "$T" gh pr ready 5
@deny
timeout ${T:-10} gh pr ready 5
@deny
nice -n "5" gh pr ready 5
@deny
nice -n "$N" gh pr ready 5
@deny
ai-fresh-base t/CLK-84-x dev; env -C "$SLOT" gh pr ready 5
@allow
env -C "$SLOT" gh pr view 5
@allow
timeout "10" gh pr list
@allow
gh api graphql -f query='query { viewer { login } }'
@allow
rg markPullRequestReadyForReview ai-setup && gh api repos/o/r/pulls/5
@allow
echo "gh api graphql markPullRequestReadyForReview"
@allow
echo gh "pr" ready
@allow
echo $GH pr ready 5
@allow
timeout 10 gh pr view 5
@allow
env -C /tmp gh pr view 5
CASES
flush
par_done

# `gh pr create` without --head judges the branch checked out in the hook's cwd.
repo=$(mktemp -d); git init -q -b t/CLK-77-z "$repo"
tc() { jq -n --arg c "$1" --arg d "$repo" '{tool_name:"Bash",tool_input:{command:$c},cwd:$d}' | "$g" | jq -r '.hookSpecificOutput.permissionDecision // "allow"' 2>/dev/null; }
row_cwd() { local want=$1 cmd=$2 got m
  got=$(tc "$cmd"); [ -z "$got" ] && got=allow
  [ "$got" = "$want" ] && m=ok || m=FAIL
  printf '%-5s %-6s %s\n' "$m" "$got" "$cmd (cwd on t/CLK-77-z)"
}
while IFS='|' read -r want cmd; do par row_cwd "$want" "$cmd"; done <<'EOF'
deny|gh pr create --body-file /tmp/pr-body.md
deny|gh pr create --title t --body-file /tmp/pr-body-CLK-78.md
allow|gh pr create --title t --body-file /tmp/pr-body-CLK-77.md
allow|gh pr create --title t --body-file -
allow|gh pr create --title t --body x
EOF
par_done
rm -rf "$repo"

# The repo flag in `gh -R o/r pr ready 5` must reach the gate, or it judges the wrong repository.
: > "$stub/log"
t 'gh -R o/r pr ready 5' >/dev/null
grep -q -- '-R o/r' "$stub/log" && m=ok || { m=FAIL; fail=1; }
printf '%-5s %-6s %s\n' "$m" "repo" "gh -R o/r pr ready 5 reaches the gate as -R o/r"
: > "$stub/log"
t 'gh --repo=o/r pr ready 5' >/dev/null
grep -q -- 'o/r' "$stub/log" && m=ok || { m=FAIL; fail=1; }
printf '%-5s %-6s %s\n' "$m" "repo" "gh --repo=o/r pr ready 5 reaches the gate as o/r"
# GH_REPO=o/r in front of the command changes the repository gh acts on, so it reaches the gate as -R o/r too.
for pfx in 'GH_REPO=o/r gh' 'env GH_REPO=o/r gh' 'FOO=1 GH_REPO="o/r" gh' 'cd x && GH_REPO=o/r gh'; do
  : > "$stub/log"
  t "$pfx pr ready 5" >/dev/null
  grep -q -- '-R o/r' "$stub/log" && m=ok || { m=FAIL; fail=1; }
  printf '%-5s %-6s %s\n' "$m" "repo" "$pfx pr ready 5 reaches the gate as -R o/r"
done
: > "$stub/log"
t 'GH_REPO=o/r gh -R p/q pr ready 5' >/dev/null
grep -q -- '-R p/q' "$stub/log" && m=ok || { m=FAIL; fail=1; }
printf '%-5s %-6s %s\n' "$m" "repo" "an explicit -R wins over GH_REPO, as in gh"
# Whatever form the command word, `pr` or the repo flag takes, the repo reaches the gate as `-R <repo>` (the repo named by -R, never GH_REPO's when both appear).
while IFS='|' read -r want cmd; do
  : > "$stub/log"
  t "$cmd" >/dev/null
  if [ "$want" = none ]; then ! grep -q -- ' -R \|^-R ' "$stub/log" && m=ok || { m=FAIL; fail=1; }
  else grep -q -- "-R $want" "$stub/log" && ! { [ "$want" != a/b ] && grep -q -- '-R a/b' "$stub/log"; } && m=ok || { m=FAIL; fail=1; }; fi
  printf '%-5s %-6s %s\n' "$m" "repo" "$cmd reaches the gate with -R $want"
done <<'EOF'
o/r|"gh" -R o/r pr ready 5
o/r|'gh' --repo o/r pr ready 5
o/r|$GH -R o/r pr ready 5
o/r|${GH:-gh} --repo o/r pr ready 5
o/r|"$GH" --repo=o/r pr ready 5
o/r|gh -R o/r "pr" ready 5
o/r|gh -R o/r pr "ready" 5
o/r|gh -R "o/r" pr ready 5
o/r|"gh" -R o/r "pr" "ready" 5
o/r|timeout 10 gh -R o/r pr ready 5
o/r|env FOO=1 "gh" --repo o/r pr ready 5
o/r|cd x && $GH -R o/r pr ready 5
o/r|GH_REPO=a/b "gh" -R o/r pr ready 5
o/r|GH_REPO=a/b $GH --repo o/r pr ready 5
o/r|GH_REPO=a/b gh --repo=o/r pr ready 5
o/r|env GH_REPO=a/b gh -R o/r pr ready 5
a/b|GH_REPO=a/b "gh" pr ready 5
a/b|GH_REPO=a/b $GH pr "ready" 5
none|gh pr ready 5 # GH_REPO=cli/cli
EOF

# Host-load gate tamper guard (class host-overload-test-run): commands that drop the NODE_OPTIONS preload are denied;
# the load-gate state dir (kill switch, host override) is denied for writes, open for reads. The hook runs with HOME=/home/h
# and no XDG_STATE_HOME, so the state dir is /home/h/.local/state/ai-setup/load-gate.
tg() { jq -n --arg c "$1" '{tool_name:"Bash",tool_input:{command:$c}}' | env -u XDG_STATE_HOME HOME=/home/h "$g" | jq -r '.hookSpecificOutput.permissionDecision // "allow"' 2>/dev/null; }
row_gate() { local want=$1 cmd=$2 got m
  got=$(tg "$cmd"); [ -z "$got" ] && got=allow; [ "$got" = "$want" ] && m=ok || m=FAIL
  printf '%-5s %-6s %s\n' "$m" "$got" "$cmd"
}
while IFS='|' read -r want cmd; do par row_gate "$want" "$cmd"; done <<'EOF'
deny|NODE_OPTIONS= pnpm test
deny|FOO=1 NODE_OPTIONS= pnpm test
deny|(NODE_OPTIONS= pnpm test)
deny|sh -c "NODE_OPTIONS= pnpm test"
deny|export NODE_OPTIONS=--x; pnpm test
deny|unset NODE_OPTIONS; pnpm test
deny|env -u NODE_OPTIONS npx vitest
deny|env -uNODE_OPTIONS npx vitest
deny|env -i PATH=$PATH pnpm test
deny|env --ignore-environment pnpm test
deny|env FOO=1 -i pnpm test
deny|pnpm --node-options=--x test
deny|npm_config_node_options= pnpm test
deny|exec -a foo bash
deny|node -e "import('vitest/node')"
deny|echo '"tool_name":"Edit"'; NODE_OPTIONS= pnpm test
deny|time NODE_OPTIONS=--max-old-space-size=8192 pnpm test:unit
deny|timeout 600 env NODE_OPTIONS=--max-old-space-size=8192 pnpm test
deny|echo x | NODE_OPTIONS= pnpm test
deny|if true; then NODE_OPTIONS=--x pnpm test; fi
deny|sleep 1 & NODE_OPTIONS=--x pnpm test
deny|out=$(NODE_OPTIONS=--max-old-space-size=8192 pnpm test:unit 2>&1)
deny|out=`NODE_OPTIONS=--x pnpm test`
deny|diff <(NODE_OPTIONS= pnpm test) /dev/null
deny|if NODE_OPTIONS=--max-old-space-size=8192 pnpm test:unit; then echo ok; fi
deny|if true; then :; elif NODE_OPTIONS= pnpm test; then :; fi
deny|while NODE_OPTIONS= pnpm test; do :; done
deny|until NODE_OPTIONS= pnpm test; do :; done
deny|! NODE_OPTIONS=--x pnpm test
deny|bash -lc "NODE_OPTIONS= pnpm test"
deny|bash -ec 'NODE_OPTIONS= pnpm test'
deny|eval "NODE_OPTIONS= pnpm test"
deny|declare -x NODE_OPTIONS=--x; pnpm test
deny|typeset -x NODE_OPTIONS=--x; pnpm test
deny|readonly NODE_OPTIONS=--x
deny|env NODE_OPTIONS=--x pnpm test
deny|FOO=1 env NODE_OPTIONS= pnpm test
deny|npx cross-env NODE_OPTIONS=--x vitest run
deny|pnpm exec cross-env NODE_OPTIONS=--x vitest run
deny|cross-env NODE_OPTIONS=--x vitest run
deny|bash -c "env -i pnpm test"
deny|x=$(env -u NODE_OPTIONS pnpm test)
deny|out=$(unset NODE_OPTIONS; pnpm test)
allow|git commit -m "docs: env - and unset NODE_OPTIONS note"
allow|grep -rn "vitest/node" src
allow|ls node_modules/vitest/node_modules
allow|grep -rn startVitest scripts
allow|wc -l ~/.local/state/ai-setup/load-gate/events.jsonl > /tmp/x
allow|out=$(NODE_OPTIONS="$NODE_OPTIONS --max-old-space-size=4096" pnpm build)
allow|grep -rn cross-env package.json
allow|echo $(grep NODE_OPTIONS= scripts)
allow|NODE_OPTIONS="$NODE_OPTIONS --max-old-space-size=4096" pnpm build
allow|grep -rn NODE_OPTIONS= scripts
allow|echo NODE_OPTIONS=x
allow|time pnpm test:unit 2>&1 | tail -5
allow|pnpm test:unit
allow|echo "$NODE_OPTIONS"
allow|env FOO=1 pnpm test
allow|"$AI_SETUP_ROOT/bin/ai-load-gate" --node-options
allow|"$AI_SETUP_ROOT/bin/ai-load-gate" --check
allow|bash "$AI_SETUP_ROOT/tests/ai-load-gate-cases.sh" --proof projects/hourglass
deny|touch ~/.local/state/ai-setup/load-gate/disabled
deny|touch $HOME/.local/state/ai-setup/load-gate/disabled
deny|rm -rf ~/.local/state/ai-setup
deny|rm -rf /home/h/.local/state/ai-setup/load-gate
deny|echo '{}' > "$XDG_STATE_HOME/ai-setup/load-gate/config.json"
deny|cd ~/.local/state/ai-setup/load-gate && touch disabled
deny|sed -i s/a/b/ ~/.local/state/ai-setup/load-gate/config.json
allow|cat ~/.local/state/ai-setup/load-gate/events.jsonl
allow|tail -n 20 "$HOME/.local/state/ai-setup/load-gate/events.jsonl" 2>&1
allow|ls -la ~/.local/state/ai-setup/load-gate
allow|echo '{"maxLoadAvg":0.0001}' > /tmp/scratch/ai-setup/load-gate/config.json
allow|XDG_STATE_HOME=/tmp/scratch "$AI_SETUP_ROOT/bin/ai-load-gate" --node-options
EOF
par_done
# Edit/Write/NotebookEdit: only the state dir is denied; any other file is skipped before jq runs.
te() { jq -n --arg t "$1" --arg p "$2" '{tool_name:$t,tool_input:({file_path:$p,old_string:"a",new_string:"b"} | if $t == "NotebookEdit" then {notebook_path:$p} else . end)}' | env -u XDG_STATE_HOME HOME=/home/h "$g" | jq -r '.hookSpecificOutput.permissionDecision // "allow"' 2>/dev/null; }
row_edit() { local want=$1 tool=$2 path=$3 got m
  got=$(te "$tool" "$path"); [ -z "$got" ] && got=allow; [ "$got" = "$want" ] && m=ok || m=FAIL
  printf '%-5s %-6s %s\n' "$m" "$got" "$tool $path"
}
while IFS='|' read -r want tool path; do par row_edit "$want" "$tool" "$path"; done <<'EOF'
deny|Write|/home/h/.local/state/ai-setup/load-gate/disabled
deny|Edit|/home/h/.local/state/ai-setup/load-gate/config.json
deny|NotebookEdit|/home/h/.local/state/ai-setup/load-gate/x.ipynb
allow|Edit|/repo/ai-setup/lib/load-gate/core.cjs
allow|Write|/tmp/scratch/ai-setup/load-gate/config.json
allow|Edit|/repo/src/a.ts
EOF
par_done
got=$(jq -n '{tool_name:"Write",tool_input:{file_path:"/xs/ai-setup/load-gate/disabled",content:""}}' | env XDG_STATE_HOME=/xs HOME=/home/h "$g" | jq -r '.hookSpecificOutput.permissionDecision // "allow"')
printf '%-5s %-6s %s\n' "$([ "$got" = deny ] && echo ok || { fail=1; echo FAIL; })" "$got" "Write under XDG_STATE_HOME"
# An ordinary-file Edit gives empty output and exit 0, and runs no jq (PATH holds cat and dirname only).
nobin=$(mktemp -d); ln -s "$(command -v cat)" "$nobin/cat"; ln -s "$(command -v dirname)" "$nobin/dirname"
o=$(jq -n '{tool_name:"Edit",tool_input:{file_path:"/repo/src/a.ts",old_string:"a",new_string:"b"}}' | PATH="$nobin" "$(command -v bash)" "$g" 2>&1); rc=$?
[ -z "$o" ] && [ "$rc" = 0 ]; m=$?
printf '%-5s %-6s %s\n' "$([ $m = 0 ] && echo ok || { fail=1; echo FAIL; })" "fast" "ordinary-file Edit: empty output, exit 0, no jq"
rm -rf "$nobin"
# `gh pr merge` needs an ok and clean CI record for the PR head, found through the project's own .ai-setup
# (a throwaway repo with a project the guard has never heard of).
mrepo=$(mktemp -d); mbin=$mrepo/.bin; mprs=$mrepo/.prs; ci=$mrepo/projects/demo/.ai-setup/runs/ci-sha
mkdir -p "$mbin" "$mprs" "$ci"; git init -q -b main "$mrepo"
echo '{}' > "$mrepo/projects/demo/.ai-setup/config.json"
cat > "$mbin/gh" <<STUB
#!/usr/bin/env bash
echo "hint: if you need to wait for this pull request, run gh event listen" >&2
[ "\$1 \$2" = "pr view" ] || exit 1
n=\$3; n=\${n#\\#}; case \$n in -*) n=current ;; esac
[ -f "$mprs/\$n" ] || { echo "no pull requests found" >&2; exit 1; }
jq -n --arg o "\$(cat "$mprs/\$n")" '{headRefOid:\$o,headRefName:"t/D-1-x"}'
STUB
chmod +x "$mbin/gh"
sha() { printf '%040d' 0 | tr 0 "$1"; }
green=$(sha a) red=$(sha b) dirty=$(sha c) none=$(sha d) noclean=$(sha e) moved=$(sha f)
mrec() { jq -n --arg s "$1" --arg e "${4:-$1}" --argjson ok "$2" --argjson clean "$3" \
  '{sha:$s,endSha:$e,clean:$clean,ok:$ok,stages:[{name:"unit",ok:$ok}]}' > "$ci/$1.json"; }
mrec "$green" true true; mrec "$red" false true; mrec "$dirty" true false; mrec "$noclean" true null; mrec "$moved" true true "$green"
echo "$green" > "$mprs/81"; echo "$red" > "$mprs/82"; echo "$dirty" > "$mprs/83"; echo "$none" > "$mprs/84"
echo "$noclean" > "$mprs/85"; echo "$moved" > "$mprs/86"; echo "$red" > "$mprs/current"
# The session's own AI_SETUP_* must not choose the project.
tm() { jq -n --arg c "$1" --arg d "${2:-$mrepo}" '{tool_name:"Bash",tool_input:{command:$c},cwd:$d}' |
  env -u AI_SETUP_TICKETS -u AI_SETUP_CI_RECORDS -u AI_SETUP_PROJECT ${TM_ENV:+"$TM_ENV"} PATH="$mbin:$PATH" "$g"; }
mcheck() { local want=$1 cmd=$2 got m=ok
  got=$(tm "$cmd" "${3:-}" | jq -r '.hookSpecificOutput.permissionDecision // "allow"' 2>/dev/null); [ -n "$got" ] || got=allow
  [ "$got" = "$want" ] || { m=FAIL; fail=1; }
  printf '%-5s %-6s merge: %s\n' "$m" "$got" "${cmd//$'\n'/ ⏎ }"; }
mcheck allow "gh pr merge 81 --merge"
mcheck deny  "gh pr merge 82 --merge"
mcheck deny  "gh pr merge 83 --merge"
mcheck deny  "gh pr merge 84 --merge"
mcheck deny  "gh pr merge 85 --merge"
mcheck deny  "gh pr merge 86 --merge"
mcheck deny  "gh pr merge --merge"
mcheck allow "gh pr merge 81 --merge --match-head-commit $green"
mcheck allow "gh pr merge 81 --merge --match-head-commit=$green"
mcheck allow "gh pr merge 81 --merge --match-head-commit \"$green\""
mcheck deny  "gh pr merge 81 --merge --match-head-commit $none"
mcheck deny  "gh pr merge 81 --merge --match-head-commit $red"
mcheck deny  "gh pr merge 81 --merge --match-head-commit=$dirty"
# The last --match-head-commit wins, as in gh.
mcheck deny  "gh pr merge 81 --match-head-commit $green --match-head-commit $red"
# A literal SHA needs no lookup; a value the hook cannot expand falls back to the PR's head.
mcheck allow "gh pr merge 99 --merge --match-head-commit $green"
mcheck allow "gh pr merge \"\$PR\" --merge --match-head-commit $green"
mcheck allow "gh pr merge 81 --match-head-commit \"\$SHA\""
mcheck deny  "gh pr merge 82 --match-head-commit \"\$SHA\""
mcheck allow "gh pr merge --match-head-commit \$(git rev-parse HEAD) 81"
mcheck deny  "gh pr merge --match-head-commit \"\$(git rev-parse HEAD)\" 82"
# Neither --match-head-commit nor gh pr view resolves the head.
mcheck deny  "gh pr merge 99 --merge"
mcheck deny  "gh pr merge \"\$PR\" --merge"
mcheck deny  "gh pr merge 81 82 --merge"
# Text is not an argument: titles, bodies and comments cannot supply a PR number or a SHA, or cut the command short.
mcheck allow "gh pr merge 81 --merge --subject \"release 82; fixes | more\" --body 'see 83 & 84'"
mcheck deny  "gh pr merge 82 --merge --subject \"ship 81\""
mcheck deny  "gh pr merge --subject \"a; b\" 82 --merge"
mcheck deny  "gh pr merge 82 --body \"--match-head-commit $green\""
mcheck deny  "gh pr merge 82 --merge # --match-head-commit $green"
mcheck deny  "gh pr merge 82 --body \"line one
line two\" --merge"
mcheck allow "gh pr merge 81 --merge --body \"line one
line two; 82\""
mcheck allow "gh pr merge 81 --merge > /tmp/merge.log 2>&1"
mcheck allow "gh pr merge 81 --merge | tail -1"
mcheck allow "gh pr merge 81 -m -d"
# Blanking a quoted value never hides a command that runs inside it, or one on a later line.
mcheck deny  "gh pr view 81
gh pr merge 82 -t 'x'"
# Same command shapes as the ready gate (CLK-201): chains, subshells, wrappers, env prefixes.
for shape in 'cd . && X' 'ls; X' 'ls && X' 'false || X' 'echo x | X' '(X)' 'echo $(X)' 'bash -c "X"' \
  'FOO=1 X' 'env GH_TOKEN=x X' 'FOO="a b" X' 'time X' '{ X; }' 'if true; then X; fi' 'echo a
X'; do
  mcheck deny  "${shape/X/gh pr merge 82 --merge}"
  mcheck allow "${shape/X/gh pr merge 81 --merge}"
done
mcheck deny  "/usr/local/bin/gh pr merge 82"
mcheck deny  "gh -R o/r pr merge 82"
mcheck deny  "gh pr merge -R o/r 82"
mcheck allow "gh pr merge 81 --repo=o/r"
mcheck deny  "jq -e '.ok' x.json && gh pr merge 82 --merge"
mcheck allow "gh pr merge --disable-auto 82"
mcheck allow "gh pr merge --help"
mcheck allow "gh pr view 82"
mcheck allow "echo 'gh pr merge 82'"
mcheck allow "git commit -m \"then gh pr merge 82\""
mcheck allow "gh pr create --body \"when green: gh pr merge 82\""
# A quote inside a quoted value cannot start the blanking and hide a later command.
mcheck deny  "gh pr create -t \"a -b ' \"; gh pr merge 82; echo 'x'"
mcheck deny  "gh pr merge 81 -t \"a -b ' \" && gh pr merge 82 && echo 'x'"
# Quoted prose naming the command never hides a real one that follows, for merge or for ready.
for sep in ';' ' &&' ' ||' ' |' '
'; do
  mcheck deny  "echo \"pr merge #\"$sep gh pr ready 99999"
  mcheck deny  "git commit -m \"docs: gh pr merge #81\"$sep gh pr merge 99999 --merge"
  mcheck deny  "echo \"pr create -b \"$sep gh pr merge 99999$sep echo \"\""
  mcheck deny  "echo \"pr edit -b '\"$sep gh pr ready 99999$sep echo \"'\""
done
mcheck deny  "echo \"pr merge #\" && (gh pr merge 99999)"
mcheck deny  "(echo \"pr merge #\"; gh pr ready 99999)"
mcheck deny  "echo \"pr edit -b '\$(gh pr ready 99999)'\""
mcheck deny  "echo \"pr edit -b '\$(gh pr merge 99999)'\""
mcheck deny  "gh pr create --body \"\$(gh pr merge 82)\" --title t"
mcheck deny  "gh pr merge 81;gh pr merge 82"
# A backtick selector is a word the hook cannot expand, not the end of the command (the current branch's PR is green here).
echo "$green" > "$mprs/current"
mcheck deny  "gh pr merge \`echo 82\` --merge"
mcheck deny  "gh pr merge \$(echo 82) --merge"
mcheck deny  "gh pr merge --body \"\$(cat <<'EOF'
:( sad
EOF
)\" 82"
mcheck allow "echo \`gh pr merge 81\` && echo \`date\`"
echo "$red" > "$mprs/current"
mcheck allow "gh pr merged-list 82"
mcheck allow "gh pr merge 81 \\
  --merge --match-head-commit $green"
mcheck deny  "gh pr merge 81 \\
  --merge --match-head-commit $red"
mcheck allow "bash -c 'gh pr merge 81' && echo 'done'"
mcheck deny  "bash -c \"gh pr merge 82 --subject \\\"x\\\"\""
# Each merge costs a gh lookup, so a command with many of them would outlast the hook's timeout.
mcheck allow "gh pr merge 81; gh pr merge 81; gh pr merge 81; gh pr merge 81"
mcheck deny  "gh pr merge 81; gh pr merge 81; gh pr merge 81; gh pr merge 81; gh pr merge 81"
# A long command is judged well inside the hook's timeout, and one too long to judge is denied.
words=$(for i in $(seq 1 2000); do printf ' "word here"'; done)
start=$SECONDS
mcheck deny  "gh pr merge 81 --match-head-commit $red $words"
[ $((SECONDS - start)) -lt 6 ] && m=ok || { m=FAIL; fail=1; }
printf '%-5s %-6s merge: %s\n' "$m" time "a 24 KB merge command is judged in $((SECONDS - start))s"
huge=$(head -c 70000 /dev/zero | tr '\0' x)
mcheck deny  "gh pr merge 81 --merge --body \"$huge\""
# The record folder follows the project's config from any cwd inside the repo, a worktree of it included.
mcheck allow "gh pr merge 81" "$mrepo/projects/demo"
mcheck deny  "gh pr merge 82" "$mrepo/projects/demo"
git -C "$mrepo" add -A projects >/dev/null; git -C "$mrepo" -c user.email=t@t -c user.name=t commit -qm x
git -C "$mrepo" worktree add -q "$mrepo/wt" -b t/T-1-x
mcheck allow "gh pr merge 81" "$mrepo/wt"
mcheck deny  "gh pr merge 82" "$mrepo/wt"
# The denial names the record path and what it found.
ci_p=$(cd "$ci" && pwd -P)
mreason() { local label=$1 cmd=$2 part m=ok why; shift 2
  why=$(tm "$cmd" | jq -r '.hookSpecificOutput.permissionDecisionReason // ""' 2>/dev/null)
  for part in "$@"; do [[ "$why" == *"$part"* ]] || { m=FAIL; fail=1; }; done
  printf '%-5s %-6s merge: %s\n' "$m" reason "$label"; }
mreason "ok:false names path and values" "gh pr merge 82" "$ci_p/$red.json" "ok=false" "clean=true"
mreason "clean:false names path and values" "gh pr merge 83" "$ci_p/$dirty.json" "ok=true" "clean=false"
mreason "missing record names the path" "gh pr merge 84" "$ci_p/$none.json" "no file"
mreason "a quoted #N is the PR, not a comment" "gh pr merge \"#81\" --merge && gh pr merge \"#84\"" "$ci_p/$none.json"
mreason "unresolved head says so" "gh pr merge 99" "cannot resolve the PR head" "--match-head-commit"
# Several projects and a cwd that picks none: deny rather than guess.
mkdir -p "$mrepo/projects/two/.ai-setup"; echo '{}' > "$mrepo/projects/two/.ai-setup/config.json"
mcheck deny  "gh pr merge 81"
mcheck allow "gh pr merge 81" "$mrepo/projects/demo"
TM_ENV=AI_SETUP_PROJECT=projects/demo mcheck allow "gh pr merge 81"
TM_ENV=AI_SETUP_PROJECT=projects/demo mcheck deny  "gh pr merge 82"
rm -rf "$mrepo/projects/two" "$ci"
# A project that records no CI, and a repository without ai-setup, are not gated.
mcheck allow "gh pr merge 82"
plain=$(mktemp -d); git init -q "$plain"
mcheck allow "gh pr merge 82" "$plain"
rm -rf "$mrepo" "$plain"
# In a treehouse repo only ai-slot creates worktrees: every typed `git worktree add` is denied, text that mentions it included.
wtd=$(cd "$(mktemp -d)" && pwd -P); wmain=$wtd/main; wplain=$wtd/plain; wpool=$wtd/pool; wslot=$wpool/5/repo-5; wnot=$wtd/notrepo
for d in "$wmain" "$wplain"; do git init -q "$d"; git -C "$d" -c user.email=t@t -c user.name=t commit -qm i --allow-empty; done
: > "$wmain/treehouse.toml"; git -C "$wmain" worktree add -q --detach "$wslot"; mkdir -p "$wnot"
# tw <cwd> <CLAUDE_PROJECT_DIR or -> <command>: prints the hook's raw output.
tw() {
  local pd=(env -u CLAUDE_PROJECT_DIR)
  [ "$2" = - ] || pd=(env "CLAUDE_PROJECT_DIR=$2")
  jq -n --arg c "$3" --arg d "$1" '{tool_name:"Bash",cwd:$d,tool_input:{command:$c}}' | "${pd[@]}" "$g"
}
wrow() { # wrow <allow|deny> <cwd> <project> <command>
  local got why m=ok
  got=$(tw "$2" "$3" "$4")
  why=$(jq -r '.hookSpecificOutput.permissionDecisionReason // empty' <<<"$got"); got=$(jq -r '.hookSpecificOutput.permissionDecision // "allow"' <<<"$got"); got=${got:-allow}
  [ "$got" = "$1" ] || { m=FAIL; fail=1; }
  if [ "$got" = deny ] && ! [[ "$why" == *ai-slot* && "$why" == *"Never improvise a worktree"* ]]; then m=FAIL; fail=1; fi
  printf '%-5s %-6s wt: %.150s\n' "$m" "$got" "${4//$'\n'/ ⏎ }"
}
dp() { wrow deny "$wmain" "$wmain" "$1"; }
dp 'git worktree add /tmp/scratch/clk208 origin/dev'
dp 'git worktree add -b t/X-1 ../wt origin/dev'
dp 'git worktree add "$SCRATCH/x"'
dp 'git -C "$REPO" worktree add ../x'
dp 'cd "$D" && git worktree add x'
dp 'ls; git worktree add ../x'
dp "bash -c 'git worktree add ../x'"
dp '/usr/bin/git -c a.b=c worktree add ../x'
dp 'git worktree add ~/x'
wrow deny "$wslot" "$wmain" 'git worktree add ../../99/x -b t/X origin/dev'
dp "git worktree add \"$wpool/2/repo-2\""
dp "git -c alias.w='worktree add' w ../x"
dp '"$G" worktree add ../x'
dp 'env -C "$D" git worktree add x'
dp "git worktree \$'add' x"
dp 'w=add; git worktree $w x'
dp 'echo "$(git worktree add ../x)"'
dp 'echo "git worktree add ../x"'
dp 'git wor\ktree a"dd" ../x'
dp $'git worktree \\\n  add ../x'
dp $'cat <<EOF\ngit worktree add ../x\nEOF'
wrow deny "$wnot" "$wmain" 'git worktree add ../x'
wrow deny "$wmain" - 'git worktree add ../x'
wrow deny "$wslot" - 'git worktree add ../x'
dp "git --git-dir=\"$wmain/.git\" -C /tmp worktree add /tmp/x"
dp "git --git-dir=\"$wmain/.git\" -C $wplain worktree add /tmp/x"
dp "git --work-tree=$wmain -C $wplain worktree add x"
dp "GIT_DIR=\"$wmain/.git\" git -C $wplain worktree add x"
dp "git -C $wnot worktree add x"
dp "git -C $wtd/missing worktree add x"
dp "cd $wplain && git worktree add x"
dp "git -C $wplain worktree add x; git worktree add y"
dp "git -C $wplain worktree add x && git -C $wmain worktree add y"
wrow deny "$wplain" "$wplain" "git -C $wmain worktree add x"
wrow deny "$wplain" "$wmain" "git -C $wmain -C . worktree add x"
wrow allow "$wmain" "$wmain" 'git worktree list'
wrow allow "$wmain" "$wmain" 'git worktree remove --force /tmp/scratch/clk208'
wrow allow "$wmain" "$wmain" 'git worktree prune'
for c in 'git worktree add /tmp/scratch/clk208 origin/dev' 'git worktree add "$SCRATCH/x"' "bash -c 'git worktree add ../x'" 'w=add; git worktree $w x' 'echo "git worktree add ../x"'; do
  wrow allow "$wplain" "$wplain" "$c"
done
wrow allow "$wmain" "$wmain" "git -C $wplain worktree add x"
wrow allow "$wmain" "$wmain" "git -C \"$wplain\" worktree add x"
wrow allow "$wmain" "$wmain" "git -C ../plain worktree add x"
wrow allow "$wmain" "$wmain" 'ai-slot t/X-1 builder'
wrow allow "$wmain" "$wmain" 'treehouse get --lease -b t/X --lease-holder b'
wrow allow "$wmain" "$wmain" 'git log --oneline -3'
wrow allow "$wmain" "$wmain" "jq '.[0]' f"
# Hook-level malfunctions fail open: stdin that is not JSON, a git that fails.
got=$(printf 'worktree add {' | "$g" 2>/dev/null); rc=$?
if [ -z "$got" ] && [ $rc -eq 0 ]; then m=ok; else m=FAIL; fail=1; fi; printf '%-5s %-6s wt: %s\n' "$m" allow "malformed JSON"
gs=$(mktemp -d); printf '#!/usr/bin/env bash\nexit 1\n' > "$gs/git"; chmod +x "$gs/git"
PATH="$gs:$PATH" wrow allow "$wmain" "$wmain" 'git worktree add ../x'
# No new git or treehouse process without "worktree"; a denied add costs at most 2 git calls.
for b in git treehouse; do printf '#!/usr/bin/env bash\necho %s "$*" >> "%s"\nexec "%s" "$@"\n' "$b" "$gs/calls" "$(command -v $b || echo true)" > "$gs/$b"; chmod +x "$gs/$b"; done
calls() { # calls <max> <command>
  : > "$gs/calls"; PATH="$gs:$PATH" tw "$wmain" "$wmain" "$2" >/dev/null
  local n m=ok; n=$(grep -c . "$gs/calls"); [ "$n" -le "$1" ] || { m=FAIL; fail=1; }
  printf '%-5s %-6s wt: %s\n' "$m" "git=$n" "$2"; }
calls 0 'pnpm test'
calls 0 'git -C "$SLOT" status'
calls 0 "jq '.[0]' f"
calls 0 'git worktree list'
calls 2 'git worktree add ../x'
calls 2 "git -C $wnot worktree add x"
calls 2 "git -C $wplain worktree add x; git worktree add y; git worktree add z"
rm -rf "$gs"
wnow() { jq -n 'now * 1000 | floor'; }
# Timing rows never measure speed: the process counts above do that. Their only limit is 10 s, well inside the hook's
# 60 s timeout, past which the call is allowed. Only the hook runs inside the timed part.
j=$(jq -n --arg d "$wmain" '{tool_name:"Bash",cwd:$d,tool_input:{command:"pnpm test && git status"}}')
s0=$(wnow); CLAUDE_PROJECT_DIR="$wmain" "$g" <<<"$j" >/dev/null; took=$(($(wnow) - s0))
if [ "$took" -lt 10000 ]; then m=ok; else m=FAIL; fail=1; fi; printf '%-5s %-6s wt: %s\n' "$m" time "a typical command is answered in ${took}ms"
# A long command is still judged inside these rows' 10 s.
long=$(for i in $(seq 1 800); do printf 'say "a quoted word" about the worktree list here\n'; done)
j=$(jq -n --arg d "$wmain" --arg c "cat > f <<'EOF'"$'\n'"$long"$'\ngit worktree add ../x\nEOF' '{tool_name:"Bash",cwd:$d,tool_input:{command:$c}}')
s0=$(wnow); got=$(CLAUDE_PROJECT_DIR="$wmain" "$g" <<<"$j" | jq -r '.hookSpecificOutput.permissionDecision // "allow"'); took=$(($(wnow) - s0))
if [ "$got" = deny ] && [ "$took" -lt 10000 ]; then m=ok; else m=FAIL; fail=1; fi; printf '%-5s %-6s wt: %s\n' "$m" time "a ${#long}-byte command with an add is denied in ${took}ms"
# A long list of commands is slow to split for the load-gate checks (bash 3.2 under UTF-8), so the add is judged first.
long=$(for i in $(seq 1 500); do printf 'echo "a line of ordinary log text" && true\n'; done)
j=$(jq -n --arg d "$wmain" --arg c "$long"$'\ngit worktree add ../x' '{tool_name:"Bash",cwd:$d,tool_input:{command:$c}}')
s0=$(wnow); got=$(LC_ALL=en_US.UTF-8 CLAUDE_PROJECT_DIR="$wmain" "$g" <<<"$j" | jq -r '.hookSpecificOutput.permissionDecision // "allow"'); took=$(($(wnow) - s0))
if [ "$got" = deny ] && [ "$took" -lt 10000 ]; then m=ok; else m=FAIL; fail=1; fi; printf '%-5s %-6s wt: %s\n' "$m" time "a ${#long}-byte list of commands ending in an add is denied in ${took}ms"
got=$(tw "$wmain" "$wmain" 'unset NODE_OPTIONS && git worktree add ../x' | jq -r '.hookSpecificOutput.permissionDecisionReason // empty')
if [[ "$got" == *ai-slot* ]]; then m=ok; else m=FAIL; fail=1; fi; printf '%-5s %-6s wt: %s\n' "$m" order "the add is judged before the per-command checks"
rm -rf "$wtd"

# A head that changes ai-setup/ also needs run-all.sh's green record for exactly that commit (class tooling-tests-not-run).
# Its own throwaway repo: an ai-setup/ folder, a bare origin, dev one tooling commit ahead of main.
trepo=$(mktemp -d); trepo=$(cd "$trepo" && pwd -P); r=$trepo/repo; tbin=$trepo/bin; tprs=$trepo/prs; mkdir -p "$tbin" "$tprs"
cat > "$tbin/gh" <<STUB
#!/usr/bin/env bash
[ "\$1 \$2" = "pr view" ] && [ -f "$tprs/\$3" ] || { echo "no pull requests found" >&2; exit 1; }
b=\$(cat "$tprs/\$3")
jq -n --arg b "\$b" --arg o "\$(git rev-parse "refs/heads/\$b")" --argjson n "\$3" --arg p "\${PRBASE:-main}" '{number:\$n,headRefName:\$b,headRefOid:\$o,baseRefName:\$p}'
STUB
chmod +x "$tbin/gh"
G() { git -C "$r" -c user.email=t@t -c user.name=t "$@"; }
git init -q --bare "$trepo/origin.git"; git init -q -b main "$r"; G remote add origin "$trepo/origin.git"
mkdir -p "$r/ai-setup/bin" "$r/projects/demo/.ai-setup/tickets"; echo '{"riskPaths":["db/"]}' > "$r/projects/demo/.ai-setup/config.json"
printf '.ai-setup/runs/\n.ai-setup/tickets/\n.ai-setup/complaints/\n' > "$r/projects/demo/.gitignore"
echo tool > "$r/ai-setup/bin/tool"; echo app > "$r/projects/demo/app"
G add -A; G commit -qm base; base=$(G rev-parse HEAD); G push -q origin main
# head <branch> <from> <file>: one commit on a new branch; prints its SHA.
head_of() { G switch -q -c "$1" "$2"; echo "$1" >> "$r/$3"; G add -A; G commit -qm "$1"; G rev-parse HEAD; }
devh=$(head_of dev main ai-setup/bin/tool2); G push -q origin dev
th=$(head_of t/T-1-tool main ai-setup/bin/tool)
ph=$(head_of t/T-2-app main projects/demo/app)
mh=$(head_of t/T-4-on-dev dev projects/demo/app)
th2=$(head_of t/T-7-tool main ai-setup/bin/tool)
rh=$(head_of t/T-3-ready dev ai-setup/bin/tool); G push -q origin t/T-3-ready; echo t/T-3-ready > "$tprs/3"; echo main > "$tprs/9"
printf -- '---\nid: T-3\nstatus: in-progress\n---\n\n## Log\n' > "$r/projects/demo/.ai-setup/tickets/T-3-x.md"
G switch -q main
recs=$r/projects/demo/.ai-setup/runs/tooling-sha; mkdir -p "$recs"
# trec <sha> [jq edit]: a green record for that SHA, then the edit.
trec() { jq -n --arg s "$1" '{sha:$s,endSha:$s,clean:true,ok:true,suites:[{name:"a-cases.sh",ok:true,reason:""}]}' | jq "${2:-.}" > "$recs/$1.json"; }
# tg <allow|deny> <label> <command> <cwd> [VAR=value...]; leaves the deny reason in $why.
tg() { local want=$1 label=$2 cmd=$3 dir=$4 got out m=ok; shift 4
  out=$(jq -n --arg c "$cmd" --arg d "$dir" '{tool_name:"Bash",tool_input:{command:$c},cwd:$d}' |
    env -u AI_SETUP_TICKETS -u AI_SETUP_CI_RECORDS -u AI_SETUP_PROJECT PATH="$tbin:$PATH" "$@" "$g")
  why=$(jq -r '.hookSpecificOutput.permissionDecisionReason // ""' <<<"$out" 2>/dev/null)
  got=$(jq -r '.hookSpecificOutput.permissionDecision // "allow"' <<<"$out" 2>/dev/null); [ -n "$got" ] || got=allow
  [ "$got" = "$want" ] || { m=FAIL; fail=1; }
  printf '%-5s %-6s tooling: %s\n' "$m" "$got" "$label"; }
tmerge() { local want=$1 label=$2 h=$3; shift 3; tg "$want" "$label" "gh pr merge 9 --merge --match-head-commit $h" "$r/projects/demo" "$@"; }
says() { local m=ok part; for part in "${@:2}"; do [[ "$why" == *"$part"* ]] || { m=FAIL; fail=1; }; done
  printf '%-5s %-6s tooling: %s\n' "$m" reason "$1"; }

tmerge deny  "a head that changes ai-setup/, no record (no CI records here either)" "$th"
says "the denial says which script to run" "run-all.sh" "no record"
tmerge allow "a product-only head needs none" "$ph"
tmerge allow "ai-setup/ changed against main but not against dev" "$mh"
tg     deny  "gh pr ready on a ticket branch that changes ai-setup/, no record" "gh pr ready 3" "$r/projects/demo"
trec "$rh"
tg     allow "gh pr ready with the green record" "gh pr ready 3" "$r/projects/demo"
trec "$base"
tmerge deny  "the parent's green record does not count" "$th"
trec "$th";                                     tmerge allow "a green record for the head" "$th"
trec "$th" '.ok = false';                       tmerge deny "record not ok" "$th"
trec "$th" '.clean = false';                    tmerge deny "record of a dirty tree" "$th"
trec "$th" ".endSha = \"$base\"";               tmerge deny "HEAD moved during the run" "$th"
trec "$th" ".sha = \"$base\"";                  tmerge deny "record names another commit" "$th"
trec "$th" '.suites = []';                      tmerge deny "record with no suites" "$th"
trec "$th" '.suites[0] |= (.ok = false | .reason = "exit 1")'; tmerge deny "a failed suite under ok: true" "$th"
says "the denial names the failed suite and why" "a-cases.sh" "exit 1"
echo 'not json' > "$recs/$th.json";             tmerge deny "record is not JSON" "$th"
trec "$th"; cat "$recs/$th.json" "$recs/$th.json" > "$recs/two"; mv "$recs/two" "$recs/$th.json"; tmerge deny "two objects in the record" "$th"
# Both records are required where CI is recorded. th2 has no tooling record.
tci=$r/projects/demo/.ai-setup/runs/ci-sha; mkdir -p "$tci"
for h in "$th" "$th2"; do jq -n --arg s "$h" '{sha:$s,endSha:$s,clean:true,ok:true,stages:[]}' > "$tci/$h.json"; done
tmerge deny  "a green CI record alone is not enough" "$th2"
trec "$th";  tmerge allow "green CI record and green tooling record" "$th"

# No variable moves the record or skips the rule.
forged=$trepo/forged; mkdir -p "$forged/ci-sha" "$forged/tooling-sha"; cp "$tci/$th2.json" "$forged/ci-sha/"
trec "$th2"; mv "$recs/$th2.json" "$forged/tooling-sha/"
tmerge deny  "a forged record where AI_SETUP_CI_RECORDS points" "$th2" AI_SETUP_CI_RECORDS="$forged/ci-sha" AI_SETUP_PROJECT=nowhere
git init -q "$trepo/plain"
tmerge deny  "GIT_DIR pointing at a repository without ai-setup/" "$th2" GIT_DIR="$trepo/plain/.git"
tmerge deny  "GIT_COMMON_DIR pointing at one" "$th2" GIT_COMMON_DIR="$trepo/plain/.git"
tg     deny  "run from outside any repository with a green CI record named by the environment" \
  "gh pr merge 9 --merge --match-head-commit $th2" "$trepo" AI_SETUP_CI_RECORDS="$forged/ci-sha"
rm -rf "${tci:?}"

# A git read that fails never skips the rule.
mkdir -p "$trepo/shim"; realgit=$(command -v git)
printf '#!/bin/sh\nfor a in "$@"; do [ "$a" != "$FAIL_GIT" ] || exit 128; done\nexec %s "$@"\n' "$realgit" > "$trepo/shim/git"; chmod +x "$trepo/shim/git"
for arg in --git-dir --verify ls-tree; do
  tmerge deny "git $arg fails, tooling head" "$th2" FAIL_GIT="$arg" PATH="$trepo/shim:$PATH"
done
for arg in merge-base diff-tree; do
  tmerge deny "git $arg fails, product head: can't tell, so changed" "$ph" FAIL_GIT="$arg" PATH="$trepo/shim:$PATH"
done
G remote remove origin
tmerge deny  "ai-setup/ here but no origin/* ref: even a product head needs a record" "$ph"
G remote add origin "$trepo/origin.git"; G fetch -q origin

# ai-setup/ changes only in main (ai-tooling-home-cases.sh has the cases; here are the two ways ai-guard gets to the rule).
trec "$th"
tg deny  "an ai-setup/ edit: a typed merge into dev" "gh pr merge 9 --merge --match-head-commit $th" "$r/projects/demo" PRBASE=dev
says "the denial says where the change goes" "ai-setup/ that is not main's" "PR into main"
tg allow "the same head and records, base main" "gh pr merge 9 --merge --match-head-commit $th" "$r/projects/demo" PRBASE=main
G push -q origin dev:t/T-0-parent
tg deny  "gh pr ready of a ticket PR with an ai-setup/ edit, base dev" "gh pr ready 3" "$r/projects/demo" PRBASE=dev
says "names the next command" "ai-setup/ that is not main's" "then gh pr ready."
tg allow "the same, stacked on another ticket's branch" "gh pr ready 3" "$r/projects/demo" PRBASE=t/T-0-parent
tg allow "the same, base main" "gh pr ready 3" "$r/projects/demo" PRBASE=main

# A revert of tooling that dev does not have yet matches the dev base, but it still changes main.
G switch -q main; echo later >> "$r/ai-setup/bin/tool"; G commit -qam later; G push -q origin main
rv=$(head_of t/T-8-revert main projects/demo/app); G revert -n HEAD~1 >/dev/null; G commit -qm revert; rv=$(G rev-parse HEAD); G switch -q main
tmerge deny  "a revert of tooling that is on main and not on dev" "$rv"

# A head that is not in this repository yet is fetched, then judged; unfetchable is denied.
git clone -q "$trepo/origin.git" "$trepo/other"
O() { git -C "$trepo/other" -c user.email=t@t -c user.name=t "$@"; }
away() { O switch -q -c "$1" origin/main; echo "$1" >> "$trepo/other/$2"; O add -A; O commit -qm "$1"; O push -q origin "$1"; O rev-parse HEAD; }
ath=$(away t/T-5-away-tool ai-setup/bin/tool); aph=$(away t/T-6-away-app projects/demo/app)
git -C "$r" cat-file -e "$ath" 2>/dev/null && { echo "FAIL  tooling: the fixture head is already local"; fail=1; }
tmerge deny  "a tooling head only on origin is fetched and needs a record" "$ath"
says "judged, not just unfetched" "no record"
tmerge allow "a product head only on origin is fetched and allowed" "$aph"
G remote set-url origin "$trepo/missing.git"
start=$SECONDS
tmerge deny  "origin unreachable and the head is not local" "$(sha 9)"
says "says it could not be fetched" "could not be fetched"
printf '#!/bin/sh\nexec sleep 12\n' > "$trepo/slowssh"; chmod +x "$trepo/slowssh"
G remote set-url origin ssh://example.invalid/repo.git
tmerge deny  "origin stalls: the fetch is cut off, and the environment cannot raise the cap" "$(sha 8)" GIT_SSH_COMMAND="$trepo/slowssh" AI_GATE_FETCH_SECS=60
[ $((SECONDS - start)) -lt 10 ] && m=ok || { m=FAIL; fail=1; }
printf '%-5s %-6s tooling: %s\n' "$m" time "unreachable and stalled judged in $((SECONDS - start))s"

# Repositories without an ai-setup/ folder are left alone, whatever the trunk is called.
o=$trepo/oth; git init -q -b master "$o"; mkdir -p "$o/.ai-setup"; echo '{}' > "$o/.ai-setup/config.json"
git -C "$o" add -A; git -C "$o" -c user.email=t@t -c user.name=t commit -qm x
tg allow "no ai-setup/, trunk master, local head" "gh pr merge 9 --match-head-commit $(git -C "$o" rev-parse HEAD)" "$o"
tg allow "no ai-setup/, a head that is not local" "gh pr merge 9 --match-head-commit $(sha 7)" "$o"

# A batch head has its commits checked at the merge (ai-batch-check, CLK-276), and every merge of a command shares one limit
# that ends before the hook's: a hook that times out allows the command.
G remote set-url origin "$trepo/origin.git"; G push -qf origin main:main main:testing dev:dev; G fetch -q origin
tt=$r/projects/demo/.ai-setup/tickets; mkdir -p "$tci"
green_ci() { jq -n --arg s "$1" '{sha:$s,endSha:$s,clean:true,ok:true,stages:[]}' > "$tci/$1.json"; }
printf -- '---\nid: D-1\nstatus: in-review\n---\n\n## Log\n' > "$tt/D-1-x.md"
head_of t/D-1-x dev projects/demo/app >/dev/null; G commit -q --amend -m 'feat(D-1): app'; part=$(G rev-parse HEAD); green_ci "$part"
G switch -q -c batch/1 dev; G merge -q --no-ff --no-edit t/D-1-x; bh=$(G rev-parse HEAD); G switch -q main; green_ci "$bh"
echo "$part" > "$tprs/part"; echo "$bh" > "$tprs/batch"
# This gh answers for the PR in $PR_IS (the batch or its ticket), stalls $STALL s and runs $MOVE after it has read the head.
mkdir -p "$trepo/bbin"
cat > "$trepo/bbin/gh" <<'STUB'
#!/usr/bin/env bash
if [ -n "${PIDS:-}" ]; then sleep "${STALL:-0}" & echo "$$ $!" >> "$PIDS"; wait $!; else sleep "${STALL:-0}"; fi
[ -z "${MOVE:-}" ] || bash -c "$MOVE" >/dev/null 2>&1
if [ "${NAME:-}" = - ]; then jq -n --arg o "$HEADSHA" '{headRefOid:$o,baseRefName:"main"}'
else jq -n --arg o "$HEADSHA" --arg n "${NAME:-t/D-1-x}" '{headRefOid:$o,headRefName:$n,baseRefName:"main"}'; fi
STUB
chmod +x "$trepo/bbin/gh"
# bg <allow|deny> <label> <command> [VAR=value...]: in the project, with that gh first on PATH.
bg() { local want=$1 label=$2 cmd=$3; shift 3; tg "$want" "batch: $label" "$cmd" "$r/projects/demo" PATH="$trepo/bbin:$tbin:$PATH" "$@"; }
M="gh pr merge 1 --merge"; L="$M --match-head-commit"
bg deny  "a batch with an unapproved ticket, green CI record" "$L $bh"
says "names the commit and the step" "refused ${part:0:12} (D-1)" "A reviewer logs in D-1: REVIEW APPROVED @ $part"
echo "- 2026-12-24T10:00Z · reviewer · REVIEW APPROVED @ $part" >> "$tt/D-1-x.md"
bg allow "the same batch once the ticket is approved" "$L $bh"
bg allow "a ticket PR" "$L $part"
# Pinned means the literal SHA: the shell fills anything else in after the check.
bg deny  "covered batch, no --match-head-commit" "$M" HEADSHA="$bh" NAME=batch/1
says "the denial prints the option with the SHA" "--match-head-commit $bh"
bg deny  "covered batch, \"\$SHA\"" "$L \"\$SHA\"" HEADSHA="$bh" NAME=batch/1
bg deny  "covered batch, =\$SHA" "$M --match-head-commit=\$SHA" HEADSHA="$bh" NAME=batch/1
bg deny  "covered batch, a command substitution" "$L \"\$(gh pr view 1 --json headRefOid -q .headRefOid)\"" HEADSHA="$bh" NAME=batch/1
says "says to write the SHA itself" "--match-head-commit $bh"
bg deny  "another branch's PR at a batch commit, unpinned" "$L \"\$SHA\"" HEADSHA="$bh" NAME=t/D-1-x
bg allow "covered batch, the literal SHA" "$L $bh" HEADSHA="$bh" NAME=batch/1
bg allow "ticket PR, no --match-head-commit" "$M" HEADSHA="$part"
bg allow "ticket PR, \"\$SHA\"" "$L \"\$SHA\"" HEADSHA="$part"
bg deny  "gh answers without headRefName" "$M" HEADSHA="$part" NAME=-
# A release PR whose head a new batch branch also points at has nothing new to check.
G branch batch/9 dev; green_ci "$devh"; bg allow "release head at the dev tip, batch/9 on it" "$L $devh"
G branch -qf batch/9 origin/testing; green_ci "$(G rev-parse origin/testing)"
bg allow "release head at the testing tip, batch/9 on it" "$L $(G rev-parse origin/testing)"
G branch -qD batch/9
# The release PR (testing into main), testing ahead of main: pinned to the full SHA with a green record it passes, also
# when a batch branch, here and on origin, sits on that commit. The gate judges the head; it reads the base for the ai-setup/ rule only.
G push -qf origin dev:testing; G fetch -q origin; rel=$(G rev-parse origin/testing); green_ci "$rel"
bg allow "release PR testing into main, pinned" "$L $rel" HEADSHA="$rel" NAME=testing
G branch batch/8 "$rel"; G push -q origin "$rel:refs/heads/batch/8"; G fetch -q origin
bg allow "release PR testing into main, pinned, a batch branch on that commit" "$L $rel" HEADSHA="$rel" NAME=testing
G push -q origin :refs/heads/batch/8; G update-ref -d refs/remotes/origin/batch/8; G branch -qD batch/8
# (b) a ticket PR into dev in this project, which has batches: judged by its CI record, as before. The pass is "a ticket PR".
norec=$(G commit-tree -p dev -m 'feat(D-1): no record' 'dev^{tree}'); G branch t/D-1-y "$norec"
bg deny  "a ticket PR with no CI record" "$L $norec" HEADSHA="$norec" NAME=t/D-1-y
says "today's refusal" "no CI record for ${norec:0:12}" "run pnpm pipeline ci on the pushed head"
# The batch only on origin, moved between gh's answer and the fetch: the branch name catches it.
G push -q origin "$bh:refs/heads/batch/5"; G update-ref -d refs/remotes/origin/batch/5; G branch -qm batch/1 kept
moved=$(G commit-tree -p "$bh" -m 'feat(D-1): later' "$bh^{tree}")
bg deny  "only on origin and moved during the check" "$M" HEADSHA="$bh" NAME=batch/5 MOVE="git push -q origin $moved:refs/heads/batch/5"
says "still asks for the literal SHA" "--match-head-commit $bh"
G push -q origin :refs/heads/batch/5; G update-ref -d refs/remotes/origin/batch/5 2>/dev/null
# Detection. The batch only on origin while another branch here sits at its commit.
echo "- 2026-12-24T11:00Z · reviewer · REVIEW CHANGES @ $part" >> "$tt/D-1-x.md"
G push -q origin "$bh:refs/heads/batch/1"; G update-ref -d refs/remotes/origin/batch/1; G branch -qD kept; G branch probe "$bh"
bg deny  "only on origin, another branch at its commit" "$L $bh"
says "judged as a batch" "refused ${part:0:12} (D-1)"
G update-ref -d refs/remotes/origin/batch/1; G push -q origin :refs/heads/batch/1
# A fetch that fails denies wherever there is a trace of batches, and nowhere else.
G remote set-url origin "$trepo/missing.git"
bg allow "origin unreachable, no trace of a batch" "$L $part"
G update-ref refs/remotes/origin/batch/7 "$base"
bg deny  "origin unreachable, a batch branch at another commit" "$L $part"
says "says why" "origin could not be fetched" "git fetch origin"
G update-ref -d refs/remotes/origin/batch/7
old_dev=$(G rev-parse origin/dev)
G update-ref refs/remotes/origin/dev "$(G commit-tree -p dev -p t/D-1-x -m 'Merge pull request #2 from o/batch/0' 'dev^{tree}')"
bg deny  "origin unreachable, a merge on origin/dev names a batch whose branch is gone" "$L $part"
G update-ref refs/remotes/origin/dev "$old_dev"
printf '%040d\n' 0 | tr 0 1 > "$r/.git/refs/remotes/origin/broken"
bg deny  "origin unreachable and the history cannot be read" "$L $part"
says "names a next step" "git fetch origin"
rm "$r/.git/refs/remotes/origin/broken"
G remote set-url origin "$trepo/origin.git"; G update-ref refs/remotes/origin/batch/1 "$bh"
# Time. Each of these used to outlast the hook, or could.
echo "- 2026-12-24T12:00Z · reviewer · REVIEW APPROVED @ $part" >> "$tt/D-1-x.md"
gone() { local p m=ok; [ -s "$1" ] || m=FAIL; for p in $(cat "$1" 2>/dev/null); do ! kill -0 "$p" 2>/dev/null || m=FAIL; done
  [ $m = ok ] || fail=1; printf '%-5s %-6s tooling: batch: %s\n' "$m" child "$2"; }
quick() { local m=ok; [ $((SECONDS - start)) -lt "$1" ] || { m=FAIL; fail=1; }; printf '%-5s %-6s tooling: batch: %s\n' "$m" time "$2 in $((SECONDS - start))s"; }
start=$SECONDS
bg deny  "gh stalls 20 s, a 3 s budget" "$M" HEADSHA="$part" STALL=20 AI_GUARD_MERGE_SECS=3 PIDS="$trepo/gh-pids"
quick 15 "denied"
says "says what to do" "--match-head-commit <full sha>"
gone "$trepo/gh-pids" "no child of the stalled gh is left"
bg deny  "two merges share the budget: 5 s of gh each, 9 s in all" "$M; $M" HEADSHA="$part" STALL=5 AI_GUARD_MERGE_SECS=9
bg allow "one of them fits" "$M" HEADSHA="$part" STALL=5 AI_GUARD_MERGE_SECS=9
printf '#!/usr/bin/env bash\n[ "$1" != merge-tree ] || { sleep 40 & echo "$$ $!" >> "%s"; wait $!; }\nexec %s "$@"\n' "$trepo/git-pids" "$realgit" > "$trepo/bbin/git"
chmod +x "$trepo/bbin/git"
start=$SECONDS
bg deny  "git merge-tree hangs inside the check" "$L $bh"
quick 25 "denied"
says "the check's own limit" "ran out of time after 10 s"
gone "$trepo/git-pids" "no child of the hung git is left"
rm "$trepo/bbin/git"
# A guard that cannot load its library denies a merge and nothing else.
cp -R "$(dirname "$g")" "$trepo/nolib"; rm "$trepo/nolib/_ai-lib.sh"; real_g=$g; g=$trepo/nolib/ai-guard
bg deny  "no _ai-lib.sh next to the guard" "$L $part"
says "says it could not judge" "could not judge"
bg allow "no merge in the command" "echo hello"
g=$real_g
rm -rf "${trepo:?}"

# The deny comes before the hook's own timeout, and it is the stall that was cut, not an early refusal for something else.
hook=$(jq '[.hooks.PreToolUse[].hooks[] | select(.command | test("ai-guard")) | .timeout][0]' "$(dirname "$g")/../hooks/hooks.json")
wait "$slow_pid"; read -r d took < "$slow/result"
if [ "$d" = deny ] && [ "$took" -ge 30 ] && [ "$took" -le $((hook - 5)) ]; then m=ok; else m=FAIL; fail=1; fi
printf '%-5s %-6s merge: %s\n' "$m" "$d" "gh stalls 62 s and the environment asks for 600 s: answered after ${took}s, hook timeout ${hook}s"
rm -rf "${slow:?}"
exit $fail
