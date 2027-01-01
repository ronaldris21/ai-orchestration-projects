#!/usr/bin/env bash
# A project without a remote: risk grading, assignment and freshness read its local dev branch. A repository that has or
# had a remote never gets that reading: one case per row of the plan's threat table (CLK-454). Each project is made by the
# real ai-bootstrap and ai-first-commit, in a temp folder. gh is a stub that fails and records its calls.
# ai-no-remote-mutations.sh runs this suite on copies of bin/ with one condition removed (AI_BIN).
set -uo pipefail
bin=${AI_BIN:-$(cd "$(dirname "$0")/../bin" && pwd -P)}
unset ${!AI_SETUP_*} ${!GIT_*} AI_FRESH_BASE_NO_FETCH CLAUDE_PLUGIN_ROOT BASH_ENV ENV
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.test GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.test
tmp=$(cd "$(mktemp -d)" && pwd -P); trap 'rm -rf "${tmp:?}"' EXIT
cd "$tmp" || exit 1   # an empty path given to git -C must never reach the caller's checkout
mkdir "$tmp/bin" "$tmp/home"; export HOME="$tmp/home"
printf '#!/bin/sh\necho "$*" >> "%s/gh.calls"\nexit 1\n' "$tmp" > "$tmp/bin/gh"; chmod +x "$tmp/bin/gh"; export PATH="$tmp/bin:$PATH"
fail=0
ok() { printf 'ok    %s\n' "$1"; }
bad() { printf 'FAIL  %s\n' "$1"; fail=1; }

# ---- fixtures: $r is the repository of the case, $C the config.json in it
C=projects/demo/.ai-setup/config.json
G() { git -C "$r" "$@"; }
save() { G add -A && G commit -qm "$1"; }
set_config() { jq "$1" "$r/$C" > "$tmp/config" && cp "$tmp/config" "$r/$C"; }
ticket() { # ticket <ID> <touches> [log line]
  printf -- '---\nid: %s\nstatus: ready\nassignee:\ntouches: %s\n---\n\n## Log\n%s' "$1" "$2" "${3:-}" > "$r/projects/demo/.ai-setup/tickets/$1-x.md"; }
# project <folder> [address of its remote]: bootstrap, first commit, on dev.
project() {
  r=$tmp/$1; git init -q "$r"; [ -z "${2:-}" ] || G remote add origin "$2"
  { "$bin/ai-bootstrap" "$r/projects/demo" && (cd "$r" && "$bin/ai-first-commit" projects/demo); } > "$tmp/out" 2>&1 ||
    { bad "fixture $1: $(tail -3 "$tmp/out")"; exit 1; }
  G switch -q dev; ticket T-1 src/a.ts; ticket T-2 auth/login.ts
}
n=0
from() { n=$((n + 1)); r=$tmp/case$n; cp -R "$tmp/$1" "$r"; }   # from <fixture>: $r is a fresh copy of it
# cut: dev gets the key and a list without the risky folders.
cut() { set_config '.remote = "none" | .riskPaths = ["nothing/"]'; save "no remote"; }

project local
# had: a project whose remote was removed after that commit. Every branch is at it, so the version without the key is only
# in dev's own history.
git init -q --bare "$tmp/origin.git"; project has "$tmp/origin.git"
from has; G remote remove origin; cut; G branch -f main dev; G branch -f testing dev; mv "$r" "$tmp/had"

# ---- checks: what ai_tips answers for the tickets folder, and what ai-risk says of a ticket in it
at=projects/demo
tips() { env "$@" bash -c '. "$1/_ai-lib.sh"; ai_tips "$2"' _ "$bin" "$r/$at/.ai-setup/tickets" 2>&1; }
risk() { local t=$1; shift; (cd "$r" && env "$@" "$bin/ai-risk" "$r/$at/.ai-setup/tickets/$t-x.md" 2>&1); }
is_local() { local t g; t=$(tips A=1); g=$(risk T-1 A=1)
  if [ "$t" = refs/heads/ ] && [ "$g" = normal ]; then ok "$1"; else bad "$1 (tips '$t', risk '$g')"; fi; }
# not_local <label> <text in the answer> [VAR=value...]: not the local reading, and the ordinary ticket is high.
not_local() { local label=$1 text=$2 t g; shift 2
  t=$(tips A=1 "$@"); g=$(risk T-1 A=1 "$@")
  if [[ $t == "origin/ "* && $t != *$'\n'* && $t == *"$text"* && $g == "high"$'\n'"high: cannot read riskPaths from origin/dev: "* ]]; then ok "$label"
  else bad "$label (tips '$t', risk '$g')"; fi; }
# origins_list <label>: origin/dev is still here as last fetched, so its list grades, not the shorter one on local dev.
origins_list() { local t g; t=$(tips A=1); g=$(risk T-2 A=1)
  if [[ $t == "origin/ "* && $g == $'high\nhigh: auth/login.ts matches auth' ]]; then ok "$1"; else bad "$1 (tips '$t', risk '$g')"; fi; }
says() { if [[ $3 == *"$2"* ]]; then ok "$1"; else bad "$1: $3"; fi; }   # says <label> <text> <output>
key='without "remote": "none"'

# ---- 1. the local reading
r=$tmp/local
is_local "no remote: an ordinary ticket is normal"
says "a risky ticket is high, by local dev's list" $'high\nhigh: auth/login.ts matches auth' "$(risk T-2 A=1)"
from local; set_config '.riskPaths = ["nothing/"]'; says "the checkout's list is not read" "matches auth" "$(risk T-2 A=1)"
save shorter; G tag dev; G reset -q --hard HEAD~1; says "a tag called dev does not stand in for the branch" "matches auth" "$(risk T-2 A=1)"
from local; set_config '.riskPaths = []'; save empty
says "a list that can't be read is high, and the local branch is named" "high: cannot read riskPaths from refs/heads/dev: " "$(risk T-1 A=1)"
from local; set_config '.maxBuilders = 1'; save later; is_local "a later version that keeps the key"
from local; G config core.hooksPath '~/hooks'; is_local "a ~ in the repository's git config"

# ---- 2. the main guard
r=$tmp/had
not_local "the remote removed, the key committed on dev, riskPaths cut down: still high" "$key"
says "and so is the risky ticket" "high: cannot read riskPaths from origin/dev: " "$(risk T-2 A=1)"
says "the refusal names the version" "$(G rev-parse "HEAD~1:$C")" "$(risk T-1 A=1)"

# ---- 3. the other rows
from has; cut; origins_list "a remote: origin/dev's list grades"
from has; cut; G branch origin/dev dev; origins_list "a remote, and a local branch called origin/dev"
from has; cut; : > "$r/.git/config"; origins_list "an emptied .git/config"
from has; cut; rm "$r/.git/config"; origins_list "a deleted .git/config"
from has; cut; G remote rename origin old > /dev/null 2>&1; not_local "the remote renamed" ""
from local; G remote add upstream "$tmp/origin.git"; not_local "a remote that is not called origin" ""
if [ "$(tips A=1)" = "origin/ " ]; then ok "with a remote listed there is no reason to print"; else bad "with a remote: '$(tips A=1)'"; fi
from local; G remote add origin "$tmp/missing.git"; not_local "a remote that can't be reached" ""
from local; G update-ref refs/remotes/upstream/dev dev; not_local "a ref left under refs/remotes/" "refs/remotes/upstream/dev"

r=$tmp/had; G rev-parse dev > "$tmp/tip"
for v in "GIT_DIR=$tmp/local/.git" "GIT_SHALLOW_FILE=$tmp/tip" "GIT_GRAFT_FILE=$tmp/tip" "GIT_CEILING_DIRECTORIES=$tmp" "GIT_LITERAL_PATHSPECS=1" \
         "AI_SETUP_PROJECT=projects/other" "AI_SETUP_TICKETS=$tmp/local/projects/demo/.ai-setup/tickets"; do
  not_local "the variable ${v%%=*}" "$key" "$v"
done
mkdir "$tmp/fake"; real=$(command -v git)
printf '#!/bin/sh\nfor a; do [ "$a" != remote ] || exit 0; done\nexec "%s" "$@"\n' "$real" > "$tmp/fake/git"
printf '#!/bin/sh\ncat > /dev/null\n' > "$tmp/fake/jq"; chmod +x "$tmp"/fake/*
not_local "another jq first on PATH" "$key" "PATH=$tmp/fake:$PATH"
from local; G remote add origin "$tmp/missing.git"; not_local "another git first on PATH" "" "PATH=$tmp/fake:$PATH"

from had; mkdir "$r/products"; G mv projects/demo products/demo; save moved
G branch -f main dev; G branch -f testing dev; at=products/demo; not_local "the project's folder moved" "$key"; at=projects/demo
from had; G replace --graft dev; not_local "the history cut by a replaced commit" "$key"
from had; cp "$tmp/tip" "$r/.git/shallow"; not_local "the history cut by a shallow file" ".git/shallow"
from had; mkdir -p "$r/.git/info"; cp "$tmp/tip" "$r/.git/info/grafts"; not_local "the history cut by a grafts file" ".git/info/grafts"
# The commit graph caches the parents of each commit: after the 20 bytes of its tree, in the CDAT chunk.
from had; set_config '.maxBuilders = 1'; save later; for b in main testing; do G branch -f $b dev; done; G commit-graph write --reachable 2> /dev/null
perl -0777 -pi -e 'my ($at, $end);
  for my $i (0 .. unpack "x6 C", $_) { my ($id, $from, $to) = unpack "x" . (8 + 12 * $i) . " a4 x4 N x8 N", $_; if ($id eq "CDAT") { ($at, $end) = ($from, $to); last } }
  for (; $at < $end; $at += 36) { substr($_, $at + 20, 4) = pack "N", 0x70000000 }' "$r/.git/objects/info/commit-graph"
if [ "$(G rev-list --all --count)" = 1 ]; then ok "fixture: that commit graph hides the older commit from a plain git"; else bad "fixture: the commit graph hides nothing"; fi
not_local "the history cut by an edited commit graph" "$key"
git clone -q -b dev "$tmp/origin.git" "$tmp/clone"; r=$tmp/clone; G remote remove origin; cut; mkdir -p "$r/projects/demo/.ai-setup/tickets"; ticket T-1 src/a.ts
not_local "a second clone without its remote" "$key"

# A new repository around the real tickets, with one clean commit of its own.
nested() { local p=$r/projects/demo; git -C "$p" init -q "$@"; git -C "$p" symbolic-ref HEAD refs/heads/dev; git -C "$p" add -A; git -C "$p" commit -qm nested; }
from had; nested; not_local "git init inside the project" "inside another repository"
not_local "the same, with GIT_CEILING_DIRECTORIES" "inside another repository" "GIT_CEILING_DIRECTORIES=$r"
from had; mkdir "$tmp/away"; nested --separate-git-dir "$tmp/away/.git"; git --git-dir="$tmp/away/.git" config core.worktree "$tmp/away"
not_local "the same, with its git folder elsewhere" "inside another repository"
from local; G init -q --separate-git-dir "$tmp/store"; not_local "a git folder that is not <checkout>/.git" "not <checkout>/.git"
from had; G branch origin/dev dev; not_local "a local branch called origin/dev" "$key"

# No room for bash's temp files: a file size limit, in blocks. versions gives $r a list of versions over one block.
# bash's own error line comes before the answer.
small() { local blocks=$1; shift; (trap '' XFSZ; ulimit -S -f "$blocks"; "$@"); }
versions() { local i; for i in $(seq 1 30); do set_config ".maxBuilders = $i"; G commit -qam "$i"; done; for i in main testing; do G branch -f $i dev; done; }
from had; versions; not_local "fixture: a long list of versions" "$key"
t=$(small 1 tips A=1); g=$(small 1 risk T-2 A=1)
if [[ ${t##*$'\n'} == "origin/ "*"cannot be read back" && $g == *$'high\nhigh: cannot read riskPaths from '* ]]; then ok "a list of versions that can't be read back"; else bad "a list that can't be read back (tips '$t', risk '$g')"; fi
g=$(cd "$r" && small 1 env AI_FRESH_BASE_NO_FETCH=1 "$bin/ai-fresh-base" dev dev 2>&1)
if [[ $g != *"refs/heads/"* ]]; then ok "and ai-fresh-base does not read the local branches"; else bad "ai-fresh-base with that list: $g"; fi
from local; versions; is_local "a long list of versions that all have the key"
# lib <blocks> <code> [VAR=value...]: runs code with the library loaded and $1 = the tickets folder.
lib() { local blocks=$1 code=$2; shift 2; small "$blocks" env A=1 "$@" bash -c '. "$1/_ai-lib.sh"; code=$2; shift 2; eval "$code"' _ "$bin" "$code" "$r/projects/demo/.ai-setup/tickets" 2>&1; }
r=$tmp/had; g=$(lib 0 'ai_read_tips "$1"; echo "[$tips]"' tips=refs/heads/)
if [ "${g##*$'\n'}" = "[origin/]" ]; then ok "a variable called tips is never the answer"; else bad "a variable called tips: $g"; fi

# ---- 4. the key
git init -q --bare "$tmp/origin2.git"; project both "$tmp/origin2.git"; set_config '.remote = "none"'; save key; G push -q origin dev
says "a remote and the key: high, and it says to remove the key" "high: cannot read riskPaths from origin/dev: config.json there says \"remote\": \"none\"" "$(risk T-1 A=1)"
says "the same when bash can't write a file" 'remove that key on dev' "$(lib 0 'ai_base_config "$1"')"
set_config 'del(.remote)'; save "no key"; G push -q origin dev
if [ "$(risk T-1 A=1)" = normal ]; then ok "and graded again once the key is gone from origin/dev"; else bad "the key removed: $(risk T-1 A=1)"; fi
G remote remove origin; not_local "a project that moved to a remote is never local again" "$key"

from local; G switch -q -c side; set_config 'del(.remote)'; save side; G switch -q dev
not_local "a branch commits config.json without the key: refused, naming the version" "$(G rev-parse "side:$C")"
G branch -q -D side; is_local "local again once that branch is deleted"
from local; G switch -q -c side; echo '{' > "$r/$C"; save side; G switch -q dev; not_local "a version that is not JSON" "$key"
from local; G switch -q -c side; echo '{"remote":"none"} {"remote":"none"}' > "$r/$C"; save side; G switch -q dev; not_local "a version of two JSON values" "$key"
# Only merge commits touch the version without the key.
from local; echo x > "$r/x"; save x; whole=$(G rev-parse 'HEAD^{tree}'); set_config 'del(.remote)'; G add -A; bare=$(G write-tree); G reset -q --hard
m=$(G commit-tree "$bare" -p HEAD -p HEAD~1 -m one); m=$(G commit-tree "$whole" -p "$m" -p HEAD~1 -m two); G reset -q --hard "$m"
not_local "a merge commit edited by hand" "$key"
r=$tmp/early; git init -q "$r"; G symbolic-ref HEAD refs/heads/dev; echo x > "$r/x"; save x; "$bin/ai-bootstrap" "$r/projects/demo" > /dev/null; ticket T-1 src/a.ts
not_local "the key is not committed yet" "no .ai-setup/config.json is committed"
from had; gone=$(G rev-parse "HEAD~1:$C"); rm -f "$r/.git/objects/${gone:0:2}/${gone:2}"; not_local "an older version that can't be read" "$key"

# ---- 5. ai-assign and ai-fresh-base
assign() { out=$(cd "$r/projects/demo" && "$bin/ai-assign" "$1" b1 2>&1); rc=$?; }
from local; assign T-1
if [ $rc = 0 ] && [ "$out" = "T-1: ready → in-progress, assignee b1" ]; then ok "ai-assign hands out the ordinary ticket, without a word about a fetch"; else bad "ai-assign T-1: $rc '$out'"; fi
assign T-2
if [ $rc = 1 ] && [[ $out == *"risk high without an approved plan"* ]]; then ok "and refuses the risky one"; else bad "ai-assign T-2: $rc '$out'"; fi
from had; assign T-1
if [ $rc = 1 ] && [[ $out == "ai-assign: cannot fetch dev; grading with origin/dev as last fetched"*"cannot read riskPaths from origin/dev"* ]]; then
  ok "a removed remote keeps ai-assign's refusal"; else bad "ai-assign, removed remote: $rc '$out'"; fi

# branch <name> <file>: one commit on a new branch from dev.
branch() { G switch -q -c "$1" dev; mkdir -p "$(dirname "$r/projects/demo/$2")"; echo "$1" > "$r/projects/demo/$2"; save "$1"; G switch -q dev; }
branches() {
  branch t/T-1-plain src/a.ts; branch t/T-2-risky auth/login.ts; branch t/T-3-clash shared.txt; branch t/T-4-planned auth/b.ts
  ticket T-3 shared.txt; ticket T-4 auth/b.ts $'- 2027-01-01 · orchestrator · PLAN APPROVED\n'; }
# fresh <exit> <label> <text> <branch> <base> [VAR=value...]; runs in ${in:-$r}.
in=""
fresh() { local want=$1 label=$2 text=$3 b=$4 base=$5 out rc; shift 5
  out=$(cd "${in:-$r}" && env A=1 "$@" "$bin/ai-fresh-base" "$b" "$base" 2>&1); rc=$?
  if [ $rc = "$want" ] && [[ $out == *"$text"* ]]; then ok "ai-fresh-base $want: $label"; else bad "ai-fresh-base $label: exit $rc, not $want: $out"; fi; }
from local; branches
fresh 0 "level with local dev" "fresh: refs/heads/t/T-1-plain contains refs/heads/dev" t/T-1-plain dev
fresh 0 "both named as on origin" "fresh: refs/heads/t/T-1-plain contains refs/heads/dev" origin/t/T-1-plain origin/dev
fresh 0 "both named in full" "fresh: refs/heads/t/T-1-plain contains refs/heads/dev" refs/heads/t/T-1-plain refs/heads/dev
fresh 0 "a full SHA" "fresh: " "$(G rev-parse t/T-1-plain)" dev
fresh 3 "a risky diff without a plan" "auth/login.ts matches auth" t/T-2-risky dev
fresh 3 "the same, named in full" "auth/login.ts matches auth" refs/heads/t/T-2-risky dev
fresh 0 "a risky diff with a plan" "fresh: " t/T-4-planned dev
G worktree add -q "$tmp/linked" t/T-1-plain; in=$tmp/linked; fresh 0 "from a linked worktree" "fresh: " t/T-1-plain dev; in=""
echo dev > "$r/projects/demo/shared.txt"; save "dev moves"
fresh 1 "dev moved" "merge refs/heads/dev and re-run CI" t/T-1-plain dev
fresh 2 "dev moved, with a conflict" "CONFLICTS" t/T-3-clash dev
G tag t/T-1-plain refs/heads/dev; G tag dev refs/heads/dev~1; fresh 1 "tags named like the branch and like dev" "stale" t/T-1-plain dev
fresh 4 "a branch that is not here" "cannot tell" t/T-9-gone dev
# The same branch name is level with dev in another repository.
here=$r; from had; branches; there=$r
r=$here; G tag -d t/T-1-plain > /dev/null; fresh 1 "GIT_DIR of another repository is not read" "stale" t/T-1-plain dev "GIT_DIR=$there/.git"
r=$there; fresh 4 "a removed remote" "git fetch origin failed" t/T-1-plain dev
fresh 3 "a removed remote, without the fetch: ungraded is high" "$key" t/T-1-plain dev AI_FRESH_BASE_NO_FETCH=1
from has; branches; G remote set-url origin "$tmp/missing.git"
fresh 4 "a remote that can't be reached" "cannot tell: git fetch origin failed, so the refs may be stale; retry. git said: " t/T-1-plain dev

if [ ! -e "$tmp/gh.calls" ]; then ok "gh is never called"; else bad "gh was called: $(cat "$tmp/gh.calls")"; fi
exit $fail
