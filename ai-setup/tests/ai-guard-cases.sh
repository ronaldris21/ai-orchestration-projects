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
@allow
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
VAR=1 gh pr ready 5
@deny
A=1 B="x y" gh pr ready 5
@deny
env gh pr ready 5
@deny
env -i X=1 gh pr ready 5
@deny
env -u HOME X=1 gh pr ready 5
@deny
/usr/bin/env X=1 gh pr ready 5
@deny
X=1 env -i gh pr ready 5
@deny
ls && VAR=1 gh pr ready 5
@deny
(env X=1 gh pr ready 5)
@deny
GH_REPO=o/r gh pr edit --add-label x
@deny
GH_REPO=x gh pr edit 84 --body-file /tmp/CLK-85/pr-body.md
@deny
env GH_REPO=x gh pr edit 84 --body-file /tmp/pr-body.md
@deny
VAR=1 gh pr create --head t/CLK-84-x --body-file /tmp/pr-body.md
@allow
GH_REPO=x gh pr edit 84 --body-file /tmp/CLK-84/pr-body.md
@allow
env -i X=1 gh pr view 84
@allow
VAR=1 gh pr list --search ready
@allow
VAR=1 echo gh pr ready 5
@allow
echo env gh pr ready 5
@deny
X=" pr create" gh pr ready 5
@deny
X=' pr edit 84' gh pr ready 5
@deny
env M=" pr create" gh pr ready 5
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
exit $fail
