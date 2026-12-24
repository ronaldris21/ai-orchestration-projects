#!/usr/bin/env bash
# run-all.sh: every suite runs, the record is honest, nothing real is reached. It runs a copy of the runner over small
# fake suites in a throwaway repo, so it never runs the real suites or itself.
set -uo pipefail
src=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(cd "$(mktemp -d)" && pwd -P); trap 'rm -rf "$tmp"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
unset AI_SETUP_PROJECT AI_SETUP_TICKETS AI_SETUP_CI_RECORDS GIT_DIR GIT_COMMON_DIR GIT_WORK_TREE BASH_ENV ENV
fail=0
ok() { if [ "$1" = 1 ]; then printf 'ok    %s\n' "$2"; else printf 'FAIL  %s: %s\n' "$2" "$(tr '\n' ' ' <<<"${3:-}" | cut -c1-600)"; fail=1; fi; }

# --- a fresh repo with the copied runner, its time limit lowered to 2 s in this copy only
n=0
fresh() {
  n=$((n + 1)); r=$tmp/r$n; t=$r/ai-setup/tests; p=$r/projects/demo; recs=$p/.ai-setup/runs/tooling-sha
  git init -q -b main "$r"; mkdir -p "$t" "$r/ai-setup/bin" "$p/.ai-setup"
  cp "$src/bin/_ai-lib.sh" "$r/ai-setup/bin/"
  cp "$src/tests/run-all.sh" "$t/" 2>/dev/null && sed -i.bak 's/^limit=600$/limit=2/' "$t/run-all.sh" && rm "$t/run-all.sh.bak"
  echo '{}' > "$p/.ai-setup/config.json"; printf '.ai-setup/runs/\n.ai-setup/tickets/\n.ai-setup/complaints/\n' > "$p/.gitignore"
}
suite() { printf '#!/usr/bin/env bash\n%s\n' "$2" > "$t/$1-cases.sh"; }
commit() { git -C "$r" add -A; git -C "$r" commit -qm x; sha=$(git -C "$r" rev-parse HEAD); }
run() { out=$(cd "${1:-$p}" && "${2:-$t/run-all.sh}" 2>&1); rc=$?; rec=$recs/$sha.json; }
is() { jq -e "$1" "$rec" >/dev/null 2>&1; }
green='.ok == true and .clean == true and .sha == .endSha and all(.suites[]; .ok == true)'
gone() { local pid; pid=$(cat "$1" 2>/dev/null) || return 1; for _ in 1 2 3 4 5 6 7 8 9 10; do kill -0 "$pid" 2>/dev/null || return 0; sleep 0.1; done; kill "$pid" 2>/dev/null; return 1; }

# --- one command, no list to maintain
fresh; suite a 'echo "ok    a"'; suite b 'echo "ok    b"; echo "ok    b2"'; commit; run
ok "$([ $rc = 0 ] && is "$green and (.suites | length == 2) and .suites[1].passed == 2" && echo 1)" "two passing suites: exit 0 and a green record" "rc=$rc $out"
suite c 'echo "ok    c"'; commit; run
ok "$([ $rc = 0 ] && is '[.suites[].name] == ["a-cases.sh","b-cases.sh","c-cases.sh"]' && echo 1)" "a third suite file is run without being listed" "rc=$rc $out"
suite b 'echo "FAIL  b broke"; exit 1'; commit; run
ok "$([ $rc = 1 ] && is '.ok == false and [.suites[].ok] == [true,false,true]' && [[ "$out" == *"b broke"* ]] && echo 1)" "one failing suite: exit 1, the others still ran and all are recorded" "rc=$rc $out"
suite b 'echo "ok    b"; exit 3'; commit; run
ok "$([ $rc = 1 ] && is '.suites[1].ok == false' && echo 1)" "a suite that exits non-zero without a FAIL line" "rc=$rc $out"
suite b 'echo "ok    b"; echo "FAIL  hidden"'; commit; run
ok "$([ $rc = 1 ] && is '.suites[1].ok == false' && echo 1)" "a suite that prints FAIL and exits 0" "rc=$rc $out"
suite b ':'; commit; run
ok "$([ $rc = 1 ] && is '.suites[1].ok == false' && echo 1)" "a suite that prints nothing" "rc=$rc $out"
fresh; commit; run
ok "$([ $rc = 1 ] && is '.ok == false and .suites == []' && echo 1)" "no suite: exit 1" "rc=$rc $out"

# --- time limit, and no child outlives its suite
fresh; suite a "sleep 30 & echo \$! > $tmp/hang.pid; echo 'ok    a'; wait"; suite b 'echo "ok    b"'; commit
start=$SECONDS; run
ok "$([ $rc = 1 ] && [[ "$out" == *"killed after 2 s"* ]] && is '[.suites[].ok] == [false,true]' && [ $((SECONDS - start)) -lt 20 ] && echo 1)" "a hanging suite is cut off and named, the next one runs" "rc=$rc $out"
ok "$(gone "$tmp/hang.pid" && echo 1)" "the hanging suite's child is killed" "$out"
suite a "sleep 30 & echo \$! > $tmp/left.pid; echo 'ok    a'"; commit; run
ok "$([ $rc = 0 ] && gone "$tmp/left.pid" && echo 1)" "a child left by a suite that ended normally is killed" "rc=$rc $out"
suite a "sleep 30 & echo \$! > $tmp/term.pid; echo 'ok    a'; wait"; commit; rm -f "$recs/$sha.json"
sed -i.bak 's/^limit=2$/limit=60/' "$t/run-all.sh" && rm "$t/run-all.sh.bak"; commit
( cd "$p" && exec "$t/run-all.sh" >/dev/null 2>&1 ) & rp=$!
for _ in $(seq 100); do [ -s "$tmp/term.pid" ] && break; sleep 0.1; done
kill -TERM $rp 2>/dev/null; wait $rp; rc=$?
ok "$([ $rc = 130 ] && [ ! -e "$recs/$sha.json" ] && gone "$tmp/term.pid" && echo 1)" "TERM in the middle: exit 130, no record, no child left" "rc=$rc"

# --- a suite stopped from outside (another process, by its pid) is interrupted: never green, not a failed case
for sig in TERM:143 KILL:137; do
  fresh; suite a "trap true EXIT; echo 'ok    a'; sleep 30 & echo \$! > $tmp/out$n.child; echo \$\$ > $tmp/out$n.pid; wait"; suite b 'echo "ok    b"'; commit
  sed -i.bak 's/^limit=2$/limit=60/' "$t/run-all.sh" && rm "$t/run-all.sh.bak"; commit
  ( cd "$p" && exec "$t/run-all.sh" >"$tmp/out$n.log" 2>&1 ) & rp=$!
  for _ in $(seq 100); do [ -s "$tmp/out$n.pid" ] && break; sleep 0.1; done
  kill -"${sig%:*}" "$(cat "$tmp/out$n.pid" 2>/dev/null)" 2>/dev/null; wait $rp; rc=$?; out=$(cat "$tmp/out$n.log"); rec=$recs/$sha.json
  why="interrupted by SIG${sig%:*} (exit ${sig#*:})"
  ok "$([ $rc = 1 ] && is ".ok == false and [.suites[].ok] == [false,true] and (.suites[0].reason | startswith(\"$why\"))" && [[ "$out" == *"KILL  a-cases.sh"*"$why"* ]] && gone "$tmp/out$n.child" && echo 1)" "a suite stopped from outside with SIG${sig%:*}: not green, reported as interrupted" "rc=$rc $out"
done

fresh; suite a 'echo "ok    a"; exit 255'; commit; run
ok "$([ $rc = 1 ] && is '.suites[0].reason == "exit 255"' && echo 1)" "an exit code above 128 that is no signal is a plain failure" "rc=$rc $out"

# --- an honest record
fresh; suite a 'echo "ok    a"'; commit; echo stray > "$r/stray"; run
ok "$([ $rc = 1 ] && is '.ok == false and .clean == false' && [[ "$out" == *"not clean"* ]] && echo 1)" "a dirty tree at the start is not green" "rc=$rc $out"
fresh; suite a "echo 'ok    a'; echo x > $tmp/r$n/left-behind"; commit; run
ok "$([ $rc = 1 ] && is '.ok == false and .clean == false' && echo 1)" "a suite that leaves a file in the checkout is not green" "rc=$rc $out"
fresh; suite a "echo 'ok    a'; git -C $tmp/r$n commit -q --allow-empty -m moved"; commit; run
ok "$([ $rc = 1 ] && is '.ok == false and .sha != .endSha' && [[ "$out" == *"HEAD moved"* ]] && echo 1)" "HEAD that moves during the run is not green" "rc=$rc $out"
fresh; suite a 'echo "ok    a"'; commit; suite stray 'echo "ok    stray"'; echo 'ai-setup/tests/stray-cases.sh' >> "$r/.git/info/exclude"; run
ok "$([ $rc = 1 ] && is '.clean == false' && echo 1)" "a suite hidden by .git/info/exclude is not green" "rc=$rc $out"
fresh; suite a 'echo "ok    a"'; commit; other=$p; fresh; suite a 'echo "ok    a"'; commit; run "$other"
ok "$([ $rc = 2 ] && [ ! -e "$recs" ] && [ ! -e "$other/.ai-setup/runs/tooling-sha" ] && echo 1)" "run from another checkout: exit 2, nothing recorded" "rc=$rc $out"
fresh; suite a 'echo "ok    a"'; commit; git -C "$r" worktree add -q "$tmp/wt$n" -b side; run "$tmp/wt$n/projects/demo" "$tmp/wt$n/ai-setup/tests/run-all.sh"
ok "$([ $rc = 0 ] && is "$green" && echo 1)" "run in a worktree: the record lands in the main checkout" "rc=$rc $out"

# --- the caller's environment changes nothing
fresh; suite a 'echo "ok    a"'; commit; git init -q "$tmp/elsewhere"; mkdir -p "$tmp/elsewhere/.ai-setup"; echo '{}' > "$tmp/elsewhere/.ai-setup/config.json"
printf 'git() { echo forged; }\n' > "$tmp/bashenv"; echo stray > "$r/stray"
AI_SETUP_PROJECT=nowhere GIT_COMMON_DIR="$tmp/elsewhere/.git" GIT_DIR="$tmp/elsewhere/.git" AI_SETUP_CI_RECORDS="$tmp/elsewhere" BASH_ENV="$tmp/bashenv" run
ok "$([ $rc = 1 ] && is ".sha == \"$sha\" and .clean == false" && echo 1)" "GIT_*, AI_SETUP_* and BASH_ENV move neither the record nor the verdict" "rc=$rc $out"

# --- isolation: private home and temp, no real tools
fresh; suite a 'gh pr list; echo "ok    a"'; commit; run
ok "$([ $rc = 1 ] && [[ "$out" == *"gh pr list"* ]] && is '.suites[0].ok == false' && echo 1)" "an unstubbed gh call fails the suite and is named" "rc=$rc $out"
suite a 'for tool in treehouse osascript curl claude; do "$tool" x; done; echo "ok    a"'; commit; run
ok "$([ $rc = 1 ] && [[ "$out" == *"treehouse x"*"osascript x"*"curl x"*"claude x"* ]] && echo 1)" "treehouse, osascript, curl and claude are fakes too" "rc=$rc $out"
suite a "printf '%s|%s|%s|%s\n' \"\$HOME\" \"\$TMPDIR\" \"\${AI_SETUP_TICKETS:-none}\" \"\$PWD\" > $tmp/env; git config user.email > $tmp/email; echo 'ok    a'"; commit
AI_SETUP_TICKETS=/shared/tickets run
IFS='|' read -r h td tk wd < "$tmp/env"
ok "$([ $rc = 0 ] && [ "$h" != "$HOME" ] && [[ "$td" == */tmp ]] && [ "$tk" = none ] && [ "${wd#/private}" = "${td#/private}" ] && [ ! -d "$h" ] && [ -s "$tmp/email" ] && echo 1)" "a suite gets a private HOME and TMPDIR, no AI_SETUP_*, a git identity; removed after" "rc=$rc $(cat "$tmp/env") $out"
suite a 'sleep 0.5; echo "ok    a"'; commit
( cd "$p" && "$t/run-all.sh" >/dev/null 2>&1 ) & one=$!; ( cd "$p" && "$t/run-all.sh" >/dev/null 2>&1 ) & two=$!
wait $one; rc1=$?; wait $two; rc2=$?; rec=$recs/$sha.json
ok "$([ $rc1 = 0 ] && [ $rc2 = 0 ] && is "$green" && echo 1)" "two runs at once are both green" "rc=$rc1,$rc2"

exit $fail
