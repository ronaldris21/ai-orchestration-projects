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

# `gh pr ready` is judged on the command words that run, never on text inside a heredoc body,
# a quoted argument or a comment. The stub gh fails every lookup, so a command the guard takes
# for a real `gh pr ready` is denied by the review gate without a network call.
# Each case below is a line "@allow" or "@deny" followed by the command (may span lines).
stub=$(mktemp -d); trap 'rm -rf "$stub"' EXIT
printf '#!/usr/bin/env bash\necho "no pull requests found" >&2\nexit 1\n' > "$stub/gh"; chmod +x "$stub/gh"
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
cat <<-EOF
	gh pr ready 5
	EOF
@allow
cat <<"EOF"
gh pr ready 5
EOF
git status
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
cat <<EOF
note: `echo gh pr ready` and \$(gh pr ready 5)
EOF
@allow
cat <<A <<B
gh pr ready 5
A
gh pr ready 6
B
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
{ gh pr ready 5; }
@deny
if true; then gh pr ready 5; fi
@deny
for i in 1; do gh pr ready 5; done
@deny
echo $(gh pr ready 5)
@deny
echo "$(gh pr ready 5)"
@deny
echo `gh pr ready 5`
@deny
echo "${x:-$(gh pr ready 5)}"
@deny
cat <(gh pr ready 5)
@deny
FOO=1 gh pr ready 5
@deny
env gh pr ready 5
@deny
env FOO=1 gh pr ready 5
@deny
env -i FOO=1 gh pr ready 5
@deny
command gh pr ready 5
@deny
exec gh pr ready 5
@deny
sudo -u bob gh pr ready 5
@deny
nohup gh pr ready 5
@deny
time gh pr ready 5
@deny
timeout 30 gh pr ready 5
@deny
/opt/homebrew/bin/gh pr ready 5
@deny
echo 5 | xargs gh pr ready
@deny
bash -c 'gh pr ready 5'
@deny
sh -c "gh pr ready 5"
@deny
bash -lc 'gh pr ready 5'
@deny
bash -c 'echo hi; gh pr ready 5'
@deny
env FOO=1 bash -c 'gh pr ready'
@deny
bash -c "bash -c 'gh pr ready 5'"
@deny
eval 'gh pr ready 5'
@deny
eval gh pr ready 5
@deny
find . -maxdepth 0 -exec gh pr ready 5 ';'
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
cat <<EOF
`gh pr ready 5`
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
gh pr 'ready' 5
@deny
gh "pr" ready 5
@deny
gh pr \ready 5
@deny
gh pr rea""dy 5
@deny
g\h pr ready 5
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
CASES
flush
exit $fail
