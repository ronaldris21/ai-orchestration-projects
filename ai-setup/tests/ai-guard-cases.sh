#!/usr/bin/env bash
# Expected: write cases allow, read/print cases deny.
g=${1:-$(cd "$(dirname "$0")/.." && pwd)/bin/ai-guard}
t() { jq -n --arg c "$1" '{tool_name:"Bash",tool_input:{command:$c}}' | "$g" | jq -r '.hookSpecificOutput.permissionDecision // "allow"' 2>/dev/null; }
r() { jq -n --arg p "$1" '{tool_name:"Read",tool_input:{file_path:$p}}' | "$g" | jq -r '.hookSpecificOutput.permissionDecision // "allow"' 2>/dev/null; }
E=".env"
fail=0
while IFS='|' read -r want cmd; do
  got=$(t "${cmd//ENV/$E}"); mark=ok; [ "$got" = "${want:-allow}" ] || [ "$want" = allow -a -z "$got" ] || mark=FAIL
  [ -z "$got" ] && got=allow; [ "$got" = "$want" ] && mark=ok || mark=FAIL
  printf '%-5s %-6s %s\n' "$mark" "$got" "${cmd//ENV/$E}"
  [ "$mark" = FAIL ] && fail=1
done <<'EOF'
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
printf '%-5s %-6s %s\n' "$([ "$(r /x/$E.dev)" = deny ] && echo ok || echo FAIL)" "read" "$E.dev"
printf '%-5s %-6s %s\n' "$([ -z "$(r /x/$E.example)" ] && echo ok || echo FAIL)" "read" "$E.example"

# `gh pr ready` stays denied wherever the text starts a command, and prose that starts a line with
# it (a heredoc body) is denied too: write such text with the Write tool, not a heredoc.
# The stub gh logs its arguments and fails every lookup except PRs 84 and 85 (ticket branches) and 90 (not one), so a command the guard takes for a real
# `gh pr ready` is denied by the review gate without a network call.
# Each case below is a line "@allow" or "@deny" followed by the command (may span lines).
stub=$(mktemp -d); trap 'rm -rf "$stub"' EXIT
cat > "$stub/gh" <<STUB
#!/usr/bin/env bash
echo "\$*" >> "$stub/log"
if [ "\$1 \$2" = "pr view" ]; then
  case \$3 in 84) echo t/CLK-84-x; exit 0 ;; 85) echo t/CLK-85-y; exit 0 ;; 90) echo t/tooling-thing; exit 0 ;; esac
fi
echo "no pull requests found" >&2
exit 1
STUB
chmod +x "$stub/gh"
PATH="$stub:$PATH"
want="" cmd=""
flush() {
  [ -n "$want" ] || return 0
  got=$(t "$cmd"); [ -z "$got" ] && got=allow
  [ "$got" = "$want" ] && mark=ok || { mark=FAIL; fail=1; }
  printf '%-5s %-6s %s\n' "$mark" "$got" "${cmd//$'\n'/ ⏎ }"
}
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

# `gh pr create` without --head judges the branch checked out in the hook's cwd.
repo=$(mktemp -d); git init -q -b t/CLK-77-z "$repo"
tc() { jq -n --arg c "$1" --arg d "$repo" '{tool_name:"Bash",tool_input:{command:$c},cwd:$d}' | "$g" | jq -r '.hookSpecificOutput.permissionDecision // "allow"' 2>/dev/null; }
while IFS='|' read -r want cmd; do
  got=$(tc "$cmd"); [ -z "$got" ] && got=allow
  [ "$got" = "$want" ] && m=ok || { m=FAIL; fail=1; }
  printf '%-5s %-6s %s\n' "$m" "$got" "$cmd (cwd on t/CLK-77-z)"
done <<'EOF'
deny|gh pr create --body-file /tmp/pr-body.md
deny|gh pr create --title t --body-file /tmp/pr-body-CLK-78.md
allow|gh pr create --title t --body-file /tmp/pr-body-CLK-77.md
allow|gh pr create --title t --body-file -
allow|gh pr create --title t --body x
EOF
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
while IFS='|' read -r want cmd; do
  got=$(tg "$cmd"); [ -z "$got" ] && got=allow; [ "$got" = "$want" ] && m=ok || { m=FAIL; fail=1; }
  printf '%-5s %-6s %s\n' "$m" "$got" "$cmd"
done <<'EOF'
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
# Edit/Write/NotebookEdit: only the state dir is denied; any other file is skipped before jq runs.
te() { jq -n --arg t "$1" --arg p "$2" '{tool_name:$t,tool_input:({file_path:$p,old_string:"a",new_string:"b"} | if $t == "NotebookEdit" then {notebook_path:$p} else . end)}' | env -u XDG_STATE_HOME HOME=/home/h "$g" | jq -r '.hookSpecificOutput.permissionDecision // "allow"' 2>/dev/null; }
while IFS='|' read -r want tool path; do
  got=$(te "$tool" "$path"); [ -z "$got" ] && got=allow; [ "$got" = "$want" ] && m=ok || { m=FAIL; fail=1; }
  printf '%-5s %-6s %s\n' "$m" "$got" "$tool $path"
done <<'EOF'
deny|Write|/home/h/.local/state/ai-setup/load-gate/disabled
deny|Edit|/home/h/.local/state/ai-setup/load-gate/config.json
deny|NotebookEdit|/home/h/.local/state/ai-setup/load-gate/x.ipynb
allow|Edit|/repo/ai-setup/lib/load-gate/core.cjs
allow|Write|/tmp/scratch/ai-setup/load-gate/config.json
allow|Edit|/repo/src/a.ts
EOF
got=$(jq -n '{tool_name:"Write",tool_input:{file_path:"/xs/ai-setup/load-gate/disabled",content:""}}' | env XDG_STATE_HOME=/xs HOME=/home/h "$g" | jq -r '.hookSpecificOutput.permissionDecision // "allow"')
printf '%-5s %-6s %s\n' "$([ "$got" = deny ] && echo ok || { fail=1; echo FAIL; })" "$got" "Write under XDG_STATE_HOME"
# An ordinary-file Edit gives empty output and exit 0, and runs no jq (PATH holds cat and dirname only).
nobin=$(mktemp -d); ln -s "$(command -v cat)" "$nobin/cat"; ln -s "$(command -v dirname)" "$nobin/dirname"
o=$(jq -n '{tool_name:"Edit",tool_input:{file_path:"/repo/src/a.ts",old_string:"a",new_string:"b"}}' | PATH="$nobin" "$(command -v bash)" "$g" 2>&1); rc=$?
[ -z "$o" ] && [ "$rc" = 0 ]; m=$?
printf '%-5s %-6s %s\n' "$([ $m = 0 ] && echo ok || { fail=1; echo FAIL; })" "fast" "ordinary-file Edit: empty output, exit 0, no jq"
rm -rf "$nobin"
exit $fail
