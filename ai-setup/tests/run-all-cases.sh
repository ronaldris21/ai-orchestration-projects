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

# --- every suite of the commit is accounted for, more of them than run at once
fresh; for x in a b c d e f g h i; do suite $x "echo 'ok    $x'"; done; commit; run
ok "$([ $rc = 0 ] && is "$green and ([.suites[].name] | join(\" \")) == ([\"a\",\"b\",\"c\",\"d\",\"e\",\"f\",\"g\",\"h\",\"i\"] | map(. + \"-cases.sh\") | join(\" \"))" && echo 1)" "nine suites all run and are recorded in name order" "rc=$rc $out"
fresh; suite a 'echo "ok    a"'; suite b 'echo "ok    b"'; commit
git -C "$r" update-index --assume-unchanged ai-setup/tests/b-cases.sh; rm "$t/b-cases.sh"; run
ok "$([ $rc = 1 ] && [[ "$out" == *"FAIL  b-cases.sh: missing"* ]] && is '.ok == false and [.suites[] | [.name, .ok]] == [["a-cases.sh",true],["b-cases.sh",false]]' && echo 1)" "a suite of the commit that is not on disk fails the run, also when git status is clean" "rc=$rc $out"
fresh; suite a "rm '$tmp/r$n/ai-setup/tests/b-cases.sh'; echo 'ok    a'"; suite b 'echo "ok    b"'; marked=$t/a-cases.sh; printf '#!/usr/bin/env bash\n# run-all: first\n%s\n' "$(tail -n +2 "$marked")" > "$marked"; printf '#!/usr/bin/env bash\n# run-all: alone\necho "ok    b"\n' > "$t/b-cases.sh"; commit; run
ok "$([ $rc = 1 ] && is '.ok == false and [.suites[].ok] == [true,false]' && echo 1)" "a suite that disappears before its turn fails the run" "rc=$rc $out"

# --- side by side under a cap, and alone
longer() { sed -i.bak 's/^limit=2$/limit=60/' "$t/run-all.sh" && rm "$t/run-all.sh.bak"; }
# meet <me> <other>: green only if the other suite is running before this one ends.
meet() { suite $1 "touch $tmp/r$n.$1; for i in \$(seq 100); do [ -e $tmp/r$n.$2 ] && break; sleep 0.1; done; [ -e $tmp/r$n.$2 ] && echo 'ok    $1 met $2' || echo 'FAIL  $1 ran without $2'"; }
fresh; meet a b; meet b a; longer; commit; run
ok "$([ $rc = 0 ] && is "$green" && echo 1)" "independent suites run side by side" "rc=$rc $out"
fresh; mkdir "$tmp/r$n.running"
for x in a b c d e f g h i; do suite $x "cd $tmp/r$n.running || exit 1; touch $x; sleep 1; ls | wc -l >> $tmp/r$n.seen; rm $x; echo 'ok    $x'"; done; longer; commit; run
most=$(sort -n "$tmp/r$n.seen" 2>/dev/null | tail -1 | tr -d ' ')
ok "$([ $rc = 0 ] && [ "${most:-0}" -gt 1 ] && [ "$most" -le "$(sed -n 's/^jobs=\([0-9]*\).*/\1/p' "$t/run-all.sh")" ] && echo 1)" "no more suites at once than the cap" "rc=$rc most=$most $out"
# overlap <me> <kind> <forbidden files>: fails if, at its start or its end, one of the forbidden files is there.
overlap() { local head=""; [ $2 != alone ] || head='# run-all: alone'
  suite $1 "$head
cd $tmp/r$n.running || exit 1; touch $2.$1
bad() { for f in $3; do [ \"\$f\" = $2.$1 ] || [ ! -e \"\$f\" ] || return 0; done; return 1; }
seen=; sleep 0.3; bad && seen=1; sleep 0.7; bad && seen=1; rm $2.$1
[ -z \"\$seen\" ] && echo 'ok    $1' || echo 'FAIL  $1 ran beside another'"; }
fresh; mkdir "$tmp/r$n.running"; overlap a alone '*'; overlap b shared 'alone.*'; overlap c alone '*'; overlap d shared 'alone.*'; longer; commit; run
ok "$([ $rc = 0 ] && is "$green and [.suites[].name] == [\"a-cases.sh\",\"b-cases.sh\",\"c-cases.sh\",\"d-cases.sh\"]" && echo 1)" "a suite marked alone has nothing beside it" "rc=$rc $out"

# --- each suite has its own folders, and two that fail at once are told apart
fresh; for x in a b; do suite $x "echo \"\$HOME \$TMPDIR \$PWD\" > $tmp/r$n.$x; echo 'ok    $x'"; done; longer; commit; run
ok "$([ $rc = 0 ] && read -r ha ta wa < "$tmp/r$n.a" && read -r hb tb wb < "$tmp/r$n.b" && [ "$ha" != "$hb" ] && [ "$ta" != "$tb" ] && [ "$wa" != "$wb" ] && echo 1)" "two suites get different HOME, TMPDIR and working folder" "rc=$rc $(cat "$tmp/r$n".[ab]) $out"
fresh; for x in a b; do other=$([ $x = a ] && echo b || echo a)
  suite $x "touch $tmp/r$n.$x; for i in \$(seq 100); do [ -e $tmp/r$n.$other ] && break; sleep 0.1; done; for i in 1 2 3 4 5; do echo \"FAIL  $x-\$i\"; sleep 0.1; done; [ $x = a ] || gh $x-call; exit 1"; done
suite c 'echo "ok    c"'; longer; commit; run
blocks=$(awk '/^FAIL  [a-z]-cases.sh/ { s = substr($2, 1, 1); n[s]++; next } /^      / { if ($0 ~ (s == "a" ? "b-" : "a-")) mixed = 1; next } { s = "" } END { print n["a"] + 0, n["b"] + 0, mixed + 0 }' <<<"$out")
ok "$([ $rc = 1 ] && is '[.suites[].ok] == [false,false,true]' && [ "$blocks" = "1 1 0" ] && [[ "$out" == *"a-5"* && "$out" == *"b-5"* ]] && is '(.suites[0].reason | contains("gh") | not) and (.suites[1].reason | contains("gh b-call"))' && echo 1)" "two suites failing at once: one block each, not mixed, the real-tool call on the right one" "rc=$rc blocks=$blocks $out"

# --- _par.sh, which the slow suites use to run their own cases side by side: nothing gets lost, or passes unheard
helper() { suite $1 'set -uo pipefail
fail=0; . "$(dirname "$0")/_par.sh"
'"$2"'
exit $fail'; }
withpar() { fresh; cp "$src/tests/_par.sh" "$t/" 2>/dev/null; longer; }
withpar; helper a 'row() { sleep "0.$2"; echo "ok    $1"; }; par row one 3; par row two 1; par row three 2; par_done'; commit; run
ok "$([ $rc = 0 ] && is "$green and .suites[0].passed == 3" && echo 1)" "rows side by side: all counted" "rc=$rc $out"
suite b 'cd "$(dirname "$0")"; fail=0; . ./_par.sh; row() { sleep "0.$2"; echo "ok    $1"; }; par row one 3; par row two 1; par_done > '"$tmp"'/order; echo "ok    b"'; commit; run
ok "$([ "$(tr '\n' ' ' < "$tmp/order")" = "ok    one ok    two " ] && echo 1)" "rows are printed in the order they were started" "$(cat "$tmp/order")"
rm "$t/b-cases.sh"
for how in 'return 3' 'sh -c "kill -KILL \$PPID"' 'echo "FAIL  no"' 'return 0'; do
  if [ "$how" = 'return 0' ]; then helper a "row() { [ \$1 = 2 ] || echo \"ok    \$1\"; }; par row 1; par row 2; par row 3; par_done"
  else helper a "row() { echo \"ok    \$1\"; [ \$1 != 2 ] || { $how; }; return 0; }; par row 1; par row 2; par row 3; par_done"; fi
  # A job that crashes or stays silent is named by the arguments par got: here the row and its number.
  case $how in
    'return 3') said='ended with exit 3: row 2' ;;
    'sh -c'*) said='ended with exit 137: row 2' ;;
    'return 0') said='reported no case: row 2' ;;
    *) said='FAIL  no' ;;
  esac
  commit; run
  ok "$([ $rc = 1 ] && is '.suites[0].ok == false' && [[ "$out" == *"$said"* ]] && echo 1)" "one bad row fails its suite and says which: $how" "rc=$rc $out"
done
helper a 'row() { return 3; }; par row "$(printf "first line\n\tsecond line %0300d" 0)"; par_done'; commit; run
line=$(grep -m1 'ended with exit 3' <<<"$out")
ok "$([[ "$line" == *'exit 3: row first line  second line 000'*'...' ]] && [ "${#line}" -lt 200 ] && echo 1)" "a long name over several lines is shown short, on one line" "rc=$rc $out"
helper a 'name=mine; row() { if [ "$name" = mine ]; then echo "ok    own name"; else echo "FAIL  name is $name"; fi; }; par row; par_done'; commit; run
ok "$([ $rc = 0 ] && is "$green" && echo 1)" "a job reads the suite's own variables, not those of par" "rc=$rc $out"
helper a 'echo "ok    a"; par_done'; commit; run
ok "$([ $rc = 1 ] && is '.suites[0].ok == false' && echo 1)" "par_done with nothing started fails" "rc=$rc $out"
# A started job nobody read fails its suite, whichever way the suite ends; the suite's own EXIT trap still runs.
for how in true 'exit 0' 'kill -TERM $$' "trap 'touch $tmp/own-trap' EXIT; exit 0"; do
  helper a "row() { echo \"\$1    \$2\"; }; par row ok one; par_done; par row FAIL two; $how"; commit; run
  ok "$([ $rc = 1 ] && is '.suites[0].ok == false' && echo 1)" "a job that par_done never read fails its suite, ending by: ${how/$tmp/<tmp>}" "rc=$rc $out"
done
ok "$([ -e "$tmp/own-trap" ] && echo 1)" "the suite's own EXIT trap still ran"
helper a 'row() { echo "$1    $2"; }; ( par row FAIL hidden ); par row ok one; par_done'; commit; run
ok "$([ $rc = 1 ] && is '.suites[0].ok == false' && echo 1)" "a job started where par_done cannot see it fails its suite" "rc=$rc $out"

# parts <body of part 2> [after the blocks] [number of parts]: a suite with three blocks, the second one as given.
parts() { printf '#!/usr/bin/env bash\nset -uo pipefail\nfail=0; . "$(dirname "$0")/_par.sh"; par_parts %s "$@"\nwhile part 1; do\necho "ok    one"\ndone\nwhile part 2; do\n%s\ndone\nwhile part 3; do\necho "ok    three"\ndone\n%s\nexit $fail\n' "${3:-3}" "$1" "${2:-}" > "$t/a-cases.sh"; }
# red <label> <text in the output> [parts args]
red() { local label=$1 text=$2; shift 2; parts "$@"; commit; run
  ok "$([ $rc = 1 ] && is '.suites[0].ok == false' && [[ "$out" == *"$text"* ]] && echo 1)" "$label" "rc=$rc $out"; }
withpar; parts 'echo "ok    two"'; commit; run
ok "$([ $rc = 0 ] && is "$green and (.suites | length == 1) and .suites[0].passed == 3" && [ "$(grep -c 'a-cases.sh' <<<"$out")" = 1 ] && echo 1)" "a suite in parts: one line, one entry, every part counted once" "rc=$rc $out"
all=$(STOP_AT_RED=1 bash "$t/a-cases.sh" 2>&1 | grep -c '^ok'); ok "$([ "$all" = 3 ] && echo 1)" "with STOP_AT_RED every part runs in one shell" "$all"
printf '#!/usr/bin/env bash\nset -uo pipefail\nfail=0; . "$(dirname "$0")/_par.sh"; par_parts 2 "$@"; while part 1; do echo "ok    one"; done; while part 2; do echo "FAIL  two"; done; exit $fail\n' > "$t/a-cases.sh"; commit; run
ok "$([ $rc = 1 ] && [[ "$out" == *"FAIL  two"* ]] && echo 1)" "parts written on one line all run" "rc=$rc $out"
for how in 'echo "ok    two"; exit 3' 'echo "FAIL  two"' 'echo "ok    two"; gh pr list' 'echo "ok    two"; exit 0'; do
  red "a suite in parts fails when part 2 does: $how" a-cases.sh "$how"
done
red "a part without a case fails" "reported no case" ':'
red "a part without a block fails" "reported no case" 'echo "ok    two"' '' 4
red "a case outside any part fails" "outside any part" 'echo "ok    two"' 'echo "ok    loose"'
red "a block for a part the suite does not have fails" "unknown part '4'" 'echo "ok    two"' 'while part 4; do echo "ok    four"; done'
red "a part inside a part fails" "inside part 2" 'echo "ok    two"; while part 3; do :; done'
red "a part opened with if, and so never closed, fails" "did not run to its end" 'echo "ok    two"' 'if part 3; then echo "ok    again"; fi'
red "a block with no part number fails, also without set -u" "unknown part" 'echo "ok    two"' 'set +u; while part; do echo "FAIL  skipped"; done'
helper a 'set +o pipefail; awk() { command awk "$@"; return 9; }; par_parts 1 "$@"; while part 1; do echo "ok    one"; done'; commit; run
ok "$([ $rc = 1 ] && is '.suites[0].ok == false' && echo 1)" "a part whose output cannot be judged fails its suite" "rc=$rc $out"

# --- time limit, and no child outlives its suite
fresh; suite a "sleep 30 & echo \$! > $tmp/hang.pid; echo 'ok    a'; wait"; suite b 'echo "ok    b"'; commit
start=$SECONDS; run
ok "$([ $rc = 1 ] && [[ "$out" == *"killed after 2 s"* ]] && is '[.suites[].ok] == [false,true]' && [ $((SECONDS - start)) -lt 20 ] && echo 1)" "a hanging suite is cut off and named, the next one runs" "rc=$rc $out"
ok "$(gone "$tmp/hang.pid" && echo 1)" "the hanging suite's child is killed" "$out"
suite a "sleep 30 & echo \$! > $tmp/left.pid; echo 'ok    a'"; commit; run
ok "$([ $rc = 0 ] && gone "$tmp/left.pid" && echo 1)" "a child left by a suite that ended normally is killed" "rc=$rc $out"
suite a "sleep 30 & echo \$! > $tmp/term.pid; echo 'ok    a'; wait"; suite b "sleep 30 & echo \$! > $tmp/term2.pid; echo 'ok    b'; wait"
printf '#!/usr/bin/env bash\n# run-all: alone\ntouch %s/alone-ran; echo "ok    c"\n' "$tmp" > "$t/c-cases.sh"
sed -i.bak 's/^limit=2$/limit=60/' "$t/run-all.sh" && rm "$t/run-all.sh.bak"; commit
( cd "$p" && exec "$t/run-all.sh" >/dev/null 2>&1 ) & rp=$!
for _ in $(seq 100); do [ -s "$tmp/term.pid" ] && [ -s "$tmp/term2.pid" ] && break; sleep 0.1; done
kill -TERM $rp 2>/dev/null; wait $rp; rc=$?
ok "$([ $rc = 130 ] && [ ! -e "$recs/$sha.json" ] && gone "$tmp/term.pid" && gone "$tmp/term2.pid" && [ ! -e "$tmp/alone-ran" ] && echo 1)" "TERM with two suites running: exit 130, no record, no child left, nothing new started" "rc=$rc"

# --- a suite stopped from outside (another process, by its pid) is interrupted: never green, not a failed case
for sig in TERM:143 KILL:137; do
  fresh; suite a "trap true EXIT; echo 'ok    a'; sleep 30 & echo \$! > $tmp/out$n.child; echo \$\$ > $tmp/out$n.pid; wait"; suite b 'echo "ok    b"'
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
