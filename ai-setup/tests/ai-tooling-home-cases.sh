#!/usr/bin/env bash
# ai-review-gate: ai-setup/ changes only in main. A merge into any other branch must leave the ai-setup/ of the newest
# main in that branch, or what the branch already had. Throwaway repos with a bare origin and a fake gh; the gate and
# git are the real ones. The last part of each refusal is tested by running the commands it prints.
#   ai-tooling-home-cases.sh [bin dir]
set -uo pipefail
bin=$(cd "${1:-$(dirname "$0")/../bin}" && pwd); gate=$bin/ai-review-gate
t=$(mktemp -d "${TMPDIR:-/tmp}/tooling-home.XXXXXX"); t=$(cd "$t" && pwd -P); trap 'rm -rf "${t:?}"' EXIT
unset AI_SETUP_TICKETS AI_SETUP_COMPLAINTS AI_SETUP_CI_RECORDS AI_SETUP_PROJECT AI_GATE_FETCH_SECS GIT_DIR GIT_COMMON_DIR GIT_WORK_TREE GH_REPO
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
mkdir -p "$t/bin"
# The fake gh: a PR into $BASE with head $HEADSHA. Every call is counted.
cat > "$t/bin/gh" <<'STUB'
#!/usr/bin/env bash
echo call >> "$GHLOG"
[ -z "${GHFAIL:-}" ] || { echo "no pull requests found" >&2; exit 1; }
jq -n --arg b "$BASE" --arg h "${HEADSHA:-}" '{number:9,baseRefName:$b,headRefOid:$h,headRefName:"x"}'
STUB
chmod +x "$t/bin/gh"; export PATH="$t/bin:$PATH" GHLOG=$t/gh.log

fail=0 why=""
is() { local m=ok; [ "$2" = "$3" ] || { m=FAIL; fail=1; }; printf '%-5s %s (%s)\n' "$m" "$1" "$3"; }
says() { local m=ok part; for part in "${@:2}"; do [[ "$why" == *"$part"* ]] || { m=FAIL; fail=1; }; done; printf '%-5s says: %s\n' "$m" "$1"; }
G() { git -C "$r" "$@"; }
c() { G add -A; G commit -qm "$1"; G rev-parse HEAD; }               # commit all, print the SHA
on() { G switch -q -C "$1" "$2"; }
pub() { G push -q -f origin "$1"; }
# repo <name>: a new repository with a bare origin and a project folder; tooling records go to $recs.
repo() { r=$t/$1; git init -q --bare "$t/$1.git"; git init -q -b main "$r"; G remote add origin "$t/$1.git"
  mkdir -p "$r/ai-setup/bin" "$r/projects/demo/.ai-setup"; echo '{"riskPaths":["db/"]}' > "$r/projects/demo/.ai-setup/config.json"
  printf '.ai-setup/runs/\n.ai-setup/tickets/\n.ai-setup/complaints/\n' > "$r/projects/demo/.gitignore"
  recs=$r/projects/demo/.ai-setup/runs/tooling-sha; mkdir -p "$recs"; }
# Every head has a green tooling record, so the rule is the only thing that can refuse it.
green() { jq -n --arg s "$1" '{sha:$s,endSha:$s,clean:true,ok:true,suites:[{name:"a",ok:true,reason:""}]}' > "$recs/$1.json"; }
# row <allow|deny> <label> <base> <head> [VAR=value...]: the merge gate, from the project folder; leaves its answer in $why.
row() { local want=$1 label=$2 b=$3 h=$4 got m=ok; shift 4; green "$h"
  why=$(cd "$r/projects/demo" && env BASE="$b" "$@" "$gate" --merge 9 --merge --match-head-commit "$h" 2>/dev/null) && got=allow || got=deny
  [ "$got" = "$want" ] || { m=FAIL; fail=1; }
  printf '%-5s %-5s ->%-7s %s\n' "$m" "$got" "$b" "$label"; [ -z "${SHOW:-}" ] || echo "      $why"; }
# follow <label> <base> [bash option]: runs the commands printed in the last refusal, word for word, in the project folder
# of the branch that is checked out, then asks the gate about the pushed head.
follow() { local cmds; cmds=$(grep -E '^  git ' <<<"$why")
  is "$1: four commands to run" 4 "$(grep -c . <<<"$cmds")"
  (cd "$r/projects/demo" && bash ${3:-} <<<"$cmds") >/dev/null 2>"$t/follow.err"
  is "$1: the last command succeeds" 0 "$?"
  row allow "$1: the retry passes" "$2" "$(G rev-parse "origin/$(G branch --show-current)")"; }

repo one
printf '1\n2\n3\n' > "$r/ai-setup/bin/tool"; echo k > "$r/ai-setup/bin/keep"; echo app > "$r/projects/demo/app"
c base >/dev/null; G branch dev; G branch testing; G push -q origin main dev testing
on dev dev; echo d > "$r/projects/demo/d"; c "dev's own work" >/dev/null; pub dev   # so dev is not simply an older main
olddev=$(G rev-parse dev)
# main moves on: m2 changes the tool; dev has not got it.
on main main; printf '1\n2\n3 main\n' > "$r/ai-setup/bin/tool"; m2=$(c M2); pub main
on t/P-1 dev; echo x >> "$r/projects/demo/app"; p=$(c p1);            row allow "product only, main is ahead" dev "$p"
row allow "release: dev as it is, main is ahead" testing "$(G rev-parse dev)"
row allow "release plan: main into testing" testing "$m2"

# --- an own change
on t/T-1 dev; echo x >> "$r/ai-setup/bin/keep"; h=$(c t1);            row deny "a tooling change into dev" dev "$h"
says "names the file" "Different (at most 10 shown): ai-setup/bin/keep"
says "the way for an own change" "open that change as a PR into main"
says "the way for a sync or a release" "If not (a sync, a release), the merge lost something"
is "the ticket ID rule is read before the commit command" yes "$([[ "$why" == *"put the ticket ID in the subject of the commit below"*"git commit -m"* ]] && echo yes)"
says "the next command" "then gh pr merge."
G switch -q -c t/T-1b "$h"; follow "the printed commands take an own change out" dev -e
is "the change is out of the branch" k "$(cat "$r/ai-setup/bin/keep")"; G switch -q t/T-1
row deny "the same into testing" testing "$h"
row deny "the same into another ticket's branch: only a ready is left out" t/P-1 "$h"
row allow "the same into main" main "$h"
row deny "the same, gh does not answer" dev "$h" GHFAIL=1; says "gh is the reason, in its own words" "gh does not say which branch" "gh said: no pull requests found"
# Without a literal head the gate asks gh for the head and the base in one call.
green "$h"; : > "$GHLOG"
why=$(cd "$r/projects/demo" && env BASE=dev HEADSHA="$h" "$gate" --merge 9 --merge 2>/dev/null) && got=allow || got=deny
is "no --match-head-commit: judged the same" deny "$got"
says "by this rule" "ai-setup/ that is not main's"
is "no --match-head-commit: gh is asked once" 1 "$(grep -c . "$GHLOG")"

# --- every kind of change counts
on t/T-2 dev; G rm -q ai-setup/bin/keep; h=$(c del);                  row deny "a deletion" dev "$h"; says "names it" "ai-setup/bin/keep"
on t/T-3 dev; chmod +x "$r/ai-setup/bin/keep"; h=$(c mode);           row deny "a mode change" dev "$h"; says "names it" "ai-setup/bin/keep"
on t/T-4 dev; G mv ai-setup/bin/keep projects/demo/keep; h=$(c out);  row deny "a rename out of ai-setup/" dev "$h"; says "names it" "ai-setup/bin/keep"
on t/T-5 dev; G mv projects/demo/app ai-setup/app; h=$(c in);         row deny "a rename into ai-setup/" dev "$h"; says "names it" "ai-setup/app"
on t/T-6 t/P-1; G merge -q --no-edit t/T-1; h=$(G rev-parse HEAD);    row deny "a ticket branch that swallowed another with tooling" dev "$h"
on t/T-7 dev; echo x >> "$r/ai-setup/bin/keep"; c a >/dev/null; G revert --no-edit HEAD >/dev/null; row allow "a change taken back on the same branch" dev "$(G rev-parse HEAD)"

# --- syncs
on t/S-1 dev; G merge -q --no-edit main; s=$(G rev-parse HEAD);       row allow "a clean sync" dev "$s"
on b1 dev; G merge -q --no-ff --no-edit t/P-1; G merge -q --no-ff --no-edit t/S-1; row allow "a batch branch that holds a sync (its tree)" dev "$(G rev-parse HEAD)"
on t/S-2 dev; G merge -q --no-commit --no-ff main >/dev/null; echo hand >> "$r/projects/demo/app"; h=$(c "sync, hand edit outside"); row allow "a sync resolved by hand outside ai-setup/" dev "$h"
on t/S-3 dev; G merge -q --no-commit --no-ff main >/dev/null; echo hand >> "$r/ai-setup/bin/keep"; h=$(c "sync, hand edit inside"); row deny "a sync with a hand edit inside ai-setup/" dev "$h"
on t/S-4 dev; G merge -q -s ours --no-edit main; h=$(G rev-parse HEAD); row deny "a sync that kept dev's ai-setup/ (drops main's change for good)" dev "$h"
G update-ref refs/remotes/origin/main "$m2^";                          row deny "the same, origin/main here is one merge old" dev "$h"; G fetch -q origin
on t/S-6 dev; printf '1\n2\n3 mine\n' > "$r/ai-setup/bin/tool"; c clash >/dev/null; h=$(G rev-parse HEAD); row deny "a change to a file that main has changed, into dev" dev "$h"
# dev takes the sync; reverting it there
on dev t/S-1; pub dev
on t/R-1 dev; G checkout -q "$m2^" -- ai-setup; h=$(c "revert tooling"); row deny "tooling on dev put back to an older main version" dev "$h"
on t/R-2 dev; echo y >> "$r/projects/demo/app"; h=$(c p);             row allow "product only, dev level with main" dev "$h"
on t/X-1 "$olddev"; printf '1\n2\n3 other\n' > "$r/ai-setup/bin/tool"; h=$(c conflict); row deny "a conflict inside ai-setup/" dev "$h"
follow "the printed commands settle a conflict inside ai-setup/" dev

# --- origin/main here is not what decides
on main main; echo M3 >> "$r/ai-setup/bin/keep"; m3=$(c M3); pub main; on t/S-5 dev; G merge -q --no-edit main; h=$(G rev-parse HEAD)
G update-ref refs/remotes/origin/main "$m2";                           row allow "a sync, origin/main here is older than it" dev "$h"
G update-ref -d refs/remotes/origin/main;                              row allow "no origin/main here, origin has it" dev "$h"
G fetch -q origin; url=$t/one.git
on t/P-9 dev; echo z > "$r/projects/demo/z"; pz=$(c z)
G update-ref -d refs/remotes/origin/main; G remote set-url origin "$t/gone.git"; row deny "no origin/main and origin cannot be read" dev "$pz"
G remote set-url origin "$url"; G fetch -q origin
# A fetch that is cut off: the answer starts with the gate's own words. stderr counts, because ai-guard reads it too.
printf '#!/bin/sh\nexec sleep 8\n' > "$t/slowssh"; chmod +x "$t/slowssh"
G remote set-url origin ssh://example.invalid/repo.git; green "$pz"
why=$(cd "$r/projects/demo" && env BASE=dev GIT_SSH_COMMAND="$t/slowssh" AI_GATE_FETCH_SECS=2 "$gate" --merge 9 --merge --match-head-commit "$pz" 2>&1) && got=allow || got=deny
is "a fetch that is cut off is refused" deny "$got"
is "and the gate's reason comes first" "ai-review-gate:" "${why%% *}"
says "and says what to check" "could not be fetched and read"
G remote set-url origin "$url"; G fetch -q origin

# --- a git read that fails is refused
mkdir -p "$t/shim"; realgit=$(command -v git)
printf '#!/bin/sh\nfor a in "$@"; do [ "$a" != "$FAIL_GIT" ] || exit 128; done\nexec %s "$@"\n' "$realgit" > "$t/shim/git"; chmod +x "$t/shim/git"
on t/T-8 dev; echo x >> "$r/ai-setup/bin/keep"; h=$(c t8)
for a in rev-list diff-tree merge-tree rev-parse fetch; do
  row deny "git $a fails, tooling head" dev "$h" FAIL_GIT="$a" PATH="$t/shim:$PATH"
  [ "$a" != merge-tree ] || says "merge-tree is the reason" "git merge-tree cannot merge"
done

# --- dev drifted behind the gate's back
G switch -q dev; old=$(G rev-parse dev); echo drift >> "$r/ai-setup/bin/keep"; c drift >/dev/null; pub dev; on t/D-1 dev; echo q > "$r/projects/demo/q"; h=$(c q)
row allow "dev already drifted: a product PR still passes" dev "$h"
on t/D-2 t/D-1; G merge -q --no-edit "$m2" >/dev/null; row allow "the same with a main it already had" dev "$(G rev-parse HEAD)"
G switch -q dev; G reset -q --hard "$old"; pub dev

# --- after a release into main there are several merge bases
on t/P-2 "$m2^"; echo late > "$r/projects/demo/late"; G add -A; GIT_COMMITTER_DATE="2099-01-01T00:00:00Z" G commit -qm late   # newer than main's commits, on old tooling; git takes no year past 2099
on testing testing; G merge -q --no-ff --no-edit t/P-2; echo rel > "$r/projects/demo/rel"; c rel >/dev/null; G merge -q --no-edit main; pub testing
row allow "release head that took main in" testing "$(G rev-parse HEAD)"
on main main; G merge -q --no-ff --no-edit testing; pub main
on dev dev; G merge -q --no-ff --no-edit t/P-2; pub dev
is "the fixture: after the release, main and dev have two merge bases" 2 "$(G merge-base --all origin/main dev | grep -c .)"
on t/C-3 dev; G merge -q --no-edit "$m3"; row allow "after a release: a sync made just before it" dev "$(G rev-parse HEAD)"
on dev dev; G merge -q --no-edit "$m3"; pub dev
on t/C-1 dev; echo w > "$r/projects/demo/w"; h=$(c w);                row allow "after a release: product PR" dev "$h"
on t/C-2 dev; G merge -q --no-edit main; h=$(G rev-parse HEAD);       row allow "after a release: a sync" dev "$h"

# --- both sides obey the rule, and git still loses a line without a conflict: two branches bring it at different places
repo two; f=$r/ai-setup/hooks.json
ins() { perl -i -pe 'print "HOOK\n" if $.=='"$1" "$f"; }
seq 1 40 > "$f"; echo o > "$r/ai-setup/old"; echo two > "$r/ai-setup/two"; c base >/dev/null
G switch -q -c b1; ins 5; c b1 >/dev/null; G switch -q -c b2 main; ins 30; c b2 >/dev/null
G switch -q main; G merge -q --no-ff --no-edit b1; G switch -q -c dev; echo d > "$r/projects/demo/d"; c d >/dev/null; G merge -q -s ours --no-edit b2
G switch -q main; G merge -q --no-ff --no-commit b2 >/dev/null; seq 1 40 > "$f"; ins 30; G rm -q ai-setup/old; h=$(c "main moves it and deletes a file")
G push -q origin main dev dev:testing; G fetch -q origin
lost=$(G merge-tree --write-tree origin/dev origin/main); rc=$?
is "the fixture: git has no conflict and loses the line that both have" "0 0" "$rc $(G show "${lost%%$'\n'*}:ai-setup/hooks.json" | grep -c HOOK)"
row deny "a PR from main itself into dev: the merge loses a line that both have" dev "$h"
G switch -q -c t/F-1; follow "the printed commands, on a new branch from main" dev -e
is "the folder is main's" "" "$(G diff --name-only origin/main HEAD -- ai-setup)"
G switch -q -c t/F-2 origin/dev; G merge -q --no-edit origin/main; row deny "a sync that lost the line" dev "$(G rev-parse HEAD)"
follow "the printed commands, on the sync's branch, with a file deleted on main" dev -e
is "the folder is main's" "" "$(G diff --name-only origin/main HEAD -- ai-setup)"
G switch -q -C dev origin/dev; echo own > "$r/ai-setup/own"; c "dev only" >/dev/null; G push -q origin dev
G switch -q -c t/F-3 dev; G merge -q --no-edit origin/main; row deny "a sync into a dev with an extra file" dev "$(G rev-parse HEAD)"
follow "the printed commands, extra file on dev, file deleted on main" dev -e
is "the folder is main's" "" "$(G diff --name-only origin/main HEAD -- ai-setup)"
# git keeps main's copy of a file that main changed and dev deleted, so the merged folder looks right: the conflict refuses.
G push -q origin dev:keep; G switch -q -C dev t/F-1; G rm -q ai-setup/two; c "dev drops a file" >/dev/null; G push -qf origin dev
G switch -q main; echo more >> "$r/ai-setup/two"; h=$(c "main changes it"); G push -q origin main; G fetch -q origin
row deny "a conflict inside ai-setup/ that git settles as on main" dev "$h"
says "names the conflict" "a conflict in there"
G switch -q -C dev origin/keep; G push -qf origin dev; G fetch -q origin
row deny "release dev -> testing: a dev with its own tooling" testing "$(G rev-parse dev)"

# --- a repository without ai-setup/
r=$t/oth; git init -q -b master "$r"; mkdir -p "$r/.ai-setup" "$r/projects/demo"; echo '{}' > "$r/.ai-setup/config.json"
c x >/dev/null; recs=$t
row allow "no ai-setup/ folder, gh dead" dev "$(G rev-parse HEAD)" GHFAIL=1
exit $fail
