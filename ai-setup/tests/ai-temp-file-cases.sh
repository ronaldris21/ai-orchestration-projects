#!/usr/bin/env bash
# How the gates read their input. ai-guard keeps no text in a temp file, so it judges the same where none can be written, and
# it denies when a tool that it reads with fails. The last block is the enforcer: it lists every here-string and
# here-document in ai-guard, which may have none.
# ai-temp-file-mutations.sh runs this suite on copies of bin/ with one of these removed (AI_BIN).
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd -P)
real=${AI_BIN:-$(cd "$here/../bin" && pwd -P)}
. "$here/_small.sh"
unset ${!AI_SETUP_*} ${!GIT_*} CLAUDE_PROJECT_DIR CLAUDE_PLUGIN_ROOT BASH_ENV ENV AI_GUARD_MERGE_SECS GH_REPO XDG_STATE_HOME
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
tmp=$(cd "$(mktemp -d)" && pwd -P); trap 'rm -rf "${tmp:?}"' EXIT
cd "$tmp" || exit 1
mkdir "$tmp/home" "$tmp/calls"; export HOME="$tmp/home"
fail=0
ok() { printf 'ok    %s\n' "$1"; }
bad() { printf 'FAIL  %s\n' "$1"; fail=1; }

# ---- fixtures: a repository that uses the pool, a second one, and a copy of bin/ whose ai-review-gate only says what it
# was asked. That stub allows PR 1, except in the second repository.
main=$tmp/main other=$tmp/other
for d in "$main" "$other"; do git init -q -b t/X-1-case "$d"; done
: > "$main/treehouse.toml"
cp -R "$real" "$tmp/bin"; g=$tmp/bin/ai-guard
cat > "$tmp/bin/ai-review-gate" <<'STUB'
#!/usr/bin/env bash
said="in ${PWD##*/}:"; for a in "$@"; do said="$said[${a:0:20}]"; done
echo "$said (batch heads checked)"
[[ "$said" == "in main:"*"[1]"* ]]
STUB
chmod +x "$tmp/bin/ai-review-gate"

# ---- checks
bash_call() { jq -n --arg c "$1" --arg d "$main" '{tool_name:"Bash",cwd:$d,tool_input:{command:$c}}'; }
# call <tool> [field=value...]: its hook input.
call() { jq -n --arg t "$1" --arg d "$main" '{tool_name:$t,cwd:$d,tool_input:($ARGS.positional | map(index("=") as $i | {(.[:$i]):.[$i+1:]}) | add // {})}' --args "${@:2}"; }
# judge <hook input> <command that runs the guard...>: sets got to allow or deny, out to all that it printed, rc.
judge() {
  local json=$1; shift
  out=$(printf '%s\n' "$json" | "$@" 2>&1); rc=$?
  got=allow
  if [ "$rc" = 2 ] || [[ "$out" == *'"permissionDecision": "deny"'* ]]; then got=deny
  elif [ "$rc" != 0 ]; then got="exit $rc"; fi
}
# row <allow|deny> <label> <text in the answer, or ""> <hook input> <command that runs the guard...>
row() {
  local want=$1 label=$2 text=$3; shift 3
  judge "$@"
  if [ "$got" = "$want" ] && [[ "$out" == *"$text"* ]]; then ok "$want: $label"; else bad "$label: want $want '$text', got $got (exit $rc): ${out:0:300}"; fi
}
# both <allow|deny> <label> <text> <hook input> [blocks, default 0]: the same answer with and without room for a temp file.
both() {
  row "$1" "$2" "$3" "$4" "$g"
  row "$1" "$2, no temp file" "$3" "$4" small "${5:-0}" "$g"
}

# The fixture itself: here a here-string can't be read back. Otherwise the rows below prove nothing.
if got=$(small 0 bash -c 'read -r x <<<"text"; echo "[${x:-}]"' 2>/dev/null) && [ "$got" = "[]" ]; then ok "the limit holds"; else bad "the limit does not hold: $got"; fi

# ---- 1. Every check of the guard
E=.env
both deny "Read of a secret file" "holds secrets" "$(call Read "file_path=/x/$E.dev")"
both deny "Grep in a secret file" "do not search secret files" "$(call Grep pattern=a "path=/x/$E.dev")"
both deny "Grep with a secret glob" "do not search secret files" "$(call Grep pattern=a path=/x "glob=$E*")"
both deny "Write of the load-gate state" "human's lever" "$(call Write "file_path=$HOME/.local/state/ai-setup/load-gate/disabled" content=)"
both deny "Write of the sprint state" "only the owner arms sprint mode" "$(call Write file_path=/p/.ai-setup/.state/sprint.json content=)"
both deny "the sprint skill that arms it" "only the owner arms sprint mode" "$(call Skill skill=sprint "args=on 8")"
both deny "a command that prints a secret file" "print or copy" "$(bash_call "git status; cat $E.dev")"
both deny "a command that prints the compose config" "compose config" "$(bash_call "ls && docker compose -f x.yml config")"
both deny "a command that writes the load-gate state" "human's lever" "$(bash_call 'ls; touch ~/.local/state/ai-setup/load-gate/disabled')"
both deny "a command that drops the preload" "bypass the host-load gate" "$(bash_call 'ls; unset NODE_OPTIONS; pnpm test')"
both deny "a command that changes the sprint state" "only the owner arms sprint mode" "$(bash_call 'ls; rm .ai-setup/.state/sprint.json')"
both deny "a worktree outside the pool" "treehouse pool" "$(bash_call 'ls; git worktree add ../x')"
both deny "gh pr edit without a number" "no PR number" "$(bash_call 'gh pr edit --title x')"
both deny "gh pr create with a body file without the ticket" "has no X-1 in its path" "$(bash_call 'gh pr create --body-file /tmp/body.md')"
both deny "the GraphQL way to mark a PR ready" "skips the ready gate" "$(bash_call "gh api graphql -f query='mutation { markPullRequestReadyForReview }'")"
both allow "Read of an ordinary file" "" "$(call Read file_path=/x/a.ts)"
both allow "Grep in an ordinary folder" "" "$(call Grep pattern=a path=/x "glob=*.ts")"
both allow "Write of an ordinary file" "" "$(call Write file_path=/x/a.ts content=a)"
both allow "the sprint skill that only asks" "" "$(call Skill skill=sprint args=status)"
both allow "an ordinary command" "" "$(bash_call 'git status && ls')"
both allow "a command that frees space" "" "$(bash_call 'df -h && rm -rf build')"

# ---- 2. What ai-review-gate is asked
both allow "gh pr ready that the gate allows" "" "$(bash_call 'gh pr ready 1')"
both deny "gh pr ready: the number" "in main:[6] " "$(bash_call 'ls && gh pr ready 6')"
both deny "gh pr ready: the repository" "in main:[-R][o/r][6] " "$(bash_call 'gh -R o/r pr ready 6')"
both deny "gh pr ready: the second one, with its own words" "in main:[6][--undo] " "$(bash_call 'gh pr ready 1; gh pr ready 6 --undo')"
both deny "gh pr ready: a cd before it" "in other:[1] " "$(bash_call 'cd ../other && gh pr ready 1')"
# Room for the reason, which ai_deadline keeps in a file, and not for the command.
long=$(printf 'word%.0s ' $(seq 400))
both allow "gh pr merge that the gate allows" "" "$(bash_call "gh pr merge 1 --body \"$long\"")" 1
both deny "gh pr merge: every word, the empty one too" 'in main:[--merge][-R][o/r][7][--body][][-t][a b][--body][word word word word ]' \
  "$(bash_call "gh -R o/r pr merge 7 --body \"\" -t 'a b' --body \"$long\"")" 1
both deny "gh pr merge: the second one" "in main:[--merge][7][--squash]" "$(bash_call "echo '$long'; gh pr merge 1; gh pr merge 7 --squash")" 1
row deny "gh pr merge with no room for the reason: it still says something" "ai-guard: " "$(bash_call "gh pr merge 7")" small 0 "$g"

# ---- 3. The call itself: what it holds is what is judged
both deny "a path that ends in a newline" "only the owner arms sprint mode" "$(call Write "file_path=/p/.ai-setup/.state/sprint.json"$'\n'"" content=)"
both deny "a field that stands in for the command" "print or copy" "$(call Bash file_path=/x/a path=/x/a "command=cat $E.dev")"
both deny "a command of several lines" "print or copy" "$(bash_call $'\n\n  ls\n\ncat '"$E.dev"$'\n\n')"
mkdir "$tmp/a"$'\n'"b"; : > "$tmp/a"$'\n'"b/treehouse.toml"; git init -q "$tmp/a"$'\n'"b"
both deny "a folder with a newline in its name" "treehouse pool" "$(jq -n --arg d "$tmp/a"$'\n'"b" '{tool_name:"Bash",cwd:$d,tool_input:{command:"git worktree add ../x"}}')"
touch "$tmp/a.md" "$tmp/b.md"   # where the guard runs
both deny "a glob is a word, not files" "in main:[*.md]" "$(bash_call 'gh pr ready *.md')"

# ---- 4. A guard that can't check denies, and says so
# tool <name> <script>: a folder that holds only that fake tool; real <name> is the real one.
tool() { local d; d=$(mktemp -d "$tmp/tool.XXXXXX"); printf '#!/usr/bin/env bash\n%s\n' "$2" > "$d/$1"; chmod +x "$d/$1"; printf '%s' "$d"; }
jq=$(command -v jq)
fake() { row deny "$2" "$3" "$4" env PATH="$1:$PATH" "$g"; }   # fake <folder> <label> <text> <hook input>
ls_call=$(bash_call ls); read_call=$(call Read file_path=/x/a.ts)
d=$(tool jq 'exit 5')
fake "$d" "jq fails: Bash" "cannot read this tool call" "$ls_call"
fake "$d" "jq fails: Read" "cannot read this tool call" "$read_call"
fake "$d" "jq fails: Grep" "cannot read this tool call" "$(call Grep pattern=a path=/x)"
fake "$d" "jq fails: Skill" "cannot read this tool call" "$(call Skill skill=why)"
fake "$d" "jq fails: Write that names the load gate" "cannot read this tool call" "$(call Write file_path=/x/a.ts content=load-gate)"
row allow "jq fails: Write of an ordinary file needs none" "" "$(call Write file_path=/x/a.ts content=a)" env PATH="$d:$PATH" "$g"
# No jq at all: a PATH with the tools that the guard needs, and not that one.
mkdir "$tmp/nojq"; for t in bash env cat dirname basename grep sed awk git; do ln -s "$(command -v "$t")" "$tmp/nojq/$t"; done
none() { row deny "$1" "$2" "$3" env PATH="$tmp/nojq" "$g"; }
none "jq is not installed: the denial names it" "jq is not installed" "$ls_call"
none "jq is not installed: a person installs it" "A person installs it in their own terminal" "$ls_call"
none "jq is not installed: Read" "jq is not installed" "$read_call"
fake "$(tool jq 'echo Bash; echo 0; echo; echo; echo "echo cut"')" "an answer that is cut short" "cannot read this tool call" "$ls_call"
fake "$(tool jq "case \"\$*\" in *permissionDecision*) exit 5;; esac; exec '$jq' \"\$@\"")" "jq can't print the denial: the reason still arrives" "print or copy" "$(bash_call "cat $E.dev")"
fake "$(tool jq "case \"\$*\" in *'map(if'*) exit 5;; esac; exec '$jq' \"\$@\"")" "jq fails on the worktree text" "cannot read this command" "$(bash_call 'git worktree add ../x')"
d=$(tool grep 'exit 2')
fake "$d" "grep fails: gh pr ready" "cannot search this command" "$(bash_call 'gh pr ready 1')"
fake "$d" "grep fails: gh pr merge" "could not judge" "$(bash_call 'gh pr merge 1')"
fake "$d" "grep fails: a worktree" "cannot search this command" "$(bash_call 'git worktree add ../x')"
fake "$(tool sed 'exit 2')" "sed fails: a secret file" "cannot read this command" "$(bash_call "cat $E.dev")"
fake "$(tool sed "case \"\$*\" in *env*example*) exec $(command -v sed) \"\$@\";; esac; exit 2")" "sed fails: gh pr ready" "cannot read the gh pr" "$(bash_call 'gh pr ready 1')"
fake "$(tool sed "case \"\$*\" in *pushd*) exit 2;; esac; exec $(command -v sed) \"\$@\"")" "sed fails: a cd before gh pr ready" "cannot read a cd" "$(bash_call 'cd ../other && gh pr ready 1')"
both deny "a call that is not JSON" "cannot read this tool call" 'worktree add {'
both deny "an empty call" "cannot read this tool call" ''
both deny "two calls in one" "cannot read this tool call" "$ls_call$read_call"
both deny "a call without a tool" "cannot read this tool call" '{"tool_input":{"command":"ls"}}'
both deny "a tool name of two lines" "cannot read this tool call" "$(call $'Read\nx' file_path=/x/a.ts)"

# ---- 5. Its cost: processes, never time
mkdir "$tmp/count"
for t in jq grep sed; do printf '#!/usr/bin/env bash\necho %s >> "%s"\nexec "%s" "$@"\n' "$t" "$tmp/calls/log" "$(command -v "$t")" > "$tmp/count/$t"; chmod +x "$tmp/count/$t"; done
count() { : > "$tmp/calls/log"; judge "$1" env PATH="$tmp/count:$PATH" "$g"; jqs=$(grep -c jq "$tmp/calls/log"); all=$(grep -c . "$tmp/calls/log"); }
count "$ls_call"; one=$all
if [ "$got" = allow ] && [ "$jqs" -ge 1 ] && [ "$jqs" -le 2 ]; then ok "one plain command: $jqs jq"; else bad "one plain command: $got, $jqs jq, want 1 or 2"; fi
count "$(bash_call "$(for i in $(seq 50); do echo "ls $i"; done)")"
if [ "$got" = allow ] && [ "$all" = "$one" ]; then ok "50 lines start as many processes as one: $all"; else bad "50 lines: $got, $all processes, one line: $one"; fi

# ---- 6. The enforcer
# temp_reads <script>: its lines that read through a temp file, as <line number>:<line>. Comment lines and shifts don't count.
temp_reads() { perl -ne 'next if /^\s*#/; my $l = $_; s/\$\(\(.*?\)\)//g; print "$.:$l" if /<</' "$1"; }
forms='use a pipe and check the status of its tool (found), split the text in memory (split), or refuse after the read: done <<<"$x" || refuse. ai-guard takes only the first two.'
found=$(temp_reads "$real/ai-guard")
if [ -s "$real/ai-guard" ] && [ -z "$found" ]; then ok "ai-guard reads nothing through a temp file"
else bad "ai-guard reads through a temp file: $forms"; printf '      %s\n' "${found//$'\n'/$'\n'      }"; fi
# planted <want: number of lines found> <label> <line to add to a copy>
planted() { local n; { cat "$real/ai-guard"; printf '%s\n' "$3"; } > "$tmp/planted"
  n=$(($(temp_reads "$tmp/planted" | wc -l) - $(temp_reads "$real/ai-guard" | wc -l)))
  if [ "$n" = "$1" ]; then ok "enforcer: $2"; else bad "enforcer: $2: $n lines, want $1"; fi; }
planted 1 "a here-string is found" '  read -r x <<<"$y"'
planted 1 "a here-document is found" 'cat <<EOF'
planted 1 "one beside a shift is found" 'x=$((1 << 2)); read -r x <<<"$y"'
planted 0 "a comment is not" '  # done <<<"$x" is not used here'
planted 0 "a shift is not" 'x=$((1 << 2))'
exit $fail
