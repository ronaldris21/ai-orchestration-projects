#!/usr/bin/env bash
# The starter pipeline of a project made from the templates: bootstrap in a throwaway repository, stages in config.json,
# `ci` green and red, and what ai-ci-record and the merge gate say to each record. Also: the templates name no stack, and
# the plugin's texts name no pipeline command of their own.
set -uo pipefail
root=$(cd "$(dirname "$0")/.." && pwd -P)
unset AI_SETUP_ROOT AI_SETUP_TICKETS AI_SETUP_PROJECT AI_SETUP_COMPLAINTS AI_SETUP_HUMAN AI_SETUP_CI_RECORDS CLAUDE_PLUGIN_ROOT
unset ${!GIT_*} BASH_ENV ENV
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.test GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.test
tmp=$(cd "$(mktemp -d)" && pwd -P); trap 'rm -rf "$tmp"' EXIT
fail=0
row() { if [ "$1" -eq 0 ]; then printf 'ok    %s\n' "$2"; else printf 'FAIL  %s (%s)\n' "$2" "$(tail -4 "$tmp/out" 2>/dev/null | tr '\n' ' ')"; fail=1; fi; }
is() { local label=$1; shift; "$@" >/dev/null 2>&1; row $? "$label"; }

# ---- the temporary project
repo=$tmp/repo p=$tmp/repo/projects/demo
git init -q -b main "$repo"
"$root/bin/ai-bootstrap" "$p" > "$tmp/out" 2>&1; row $? "bootstrap"
is "bootstrap copies the pipeline" cmp "$root/templates/pipeline/pipeline.mjs" "$p/scripts/pipeline.mjs"
cfg=$p/.ai-setup/config.json records=$p/.ai-setup/runs/ci-sha
cmd=$(jq -r '.pipelineCommand // "false"' "$cfg")
G() { git -C "$repo" "$@"; }
head() { G rev-parse HEAD; }
# run [dir] <args...>: the command of config.json, as an agent types it. Sets rc.
run() { local dir=$p; case ${1:-} in /*) dir=$1; shift ;; esac; (cd "$dir" && exec $cmd "$@") > "$tmp/out" 2>&1; rc=$?; }
says() { grep -qE -- "$1" "$tmp/out"; }
# commit <ciStages as JSON>: commits that config on main.
commit() { local t; t=$(jq --argjson s "$1" '.ciStages = $s' "$cfg") && printf '%s\n' "$t" > "$cfg"; G add -A; G commit -qm "stages" --allow-empty; }
# agree yes|no <sha> <label>: ai-ci-record and the merge gate both accept, or both refuse, the record of that commit.
agree() {
  local want=$1 sha=$2 a=no b=no
  "$root/bin/ai-ci-record" "$sha" "$p" > "$tmp/a" 2>&1 && a=yes
  (cd "$p" && "$root/bin/ai-review-gate" --merge 1 --match-head-commit "$sha") > "$tmp/b" 2>&1 && b=yes
  [ "$a$b" = "$want$want" ]; row $? "$3: ai-ci-record $a, merge gate $b"
}
mkdir -p "$records"  # the gate asks for a record once this folder exists
two='[{"name":"lint","run":"test -d .ai-setup"},{"name":"test","run":"test ! -e .ai-setup/runs/red"},{"name":"last","run":"mkdir -p .ai-setup/runs; touch .ai-setup/runs/last"}]'

# ---- green, then red on the same commit
commit "$two"; sha=$(head)
run ci; [ $rc -eq 0 ]; row $? "a green run exits 0"
agree yes "$sha" "green"
is "the record has Hourglass's fields and every stage" jq -e --arg s "$sha" '(keys == ["branch","clean","endSha","finishedAt","ok","sha","stages","startedAt"])
  and .sha == $s and .branch == "main" and ([.stages[].name] == ["lint","test","last"]) and all(.stages[]; .ok == true and (.seconds | type) == "number")
  and (.startedAt | test("Z$")) and (.finishedAt | test("Z$"))' "$records/$sha.json"
run status; [ $rc -eq 0 ] && says "is green"; row $? "status shows the green commit, exit 0"
touch "$p/.ai-setup/runs/red"; rm -f "$p/.ai-setup/runs/last"
run ci; [ $rc -ne 0 ] && says "test"; row $? "a red run exits non-zero and names the stage"
[ ! -e "$p/.ai-setup/runs/last" ]; row $? "nothing runs after the first failure"
agree no "$sha" "red, after a green run of the same commit"
is "the red record lists what ran" jq -e '.ok == false and .clean == true and ([.stages[] | [.name, .ok]] == [["lint",true],["test",false]])' "$records/$sha.json"
run status; [ $rc -ne 0 ] && says "not green"; row $? "status of a red commit exits non-zero"
rm "$p/.ai-setup/runs/red"; run ci; agree yes "$sha" "green again once it passes"
[ -z "$(find "$records" -type f ! -name '*.json')" ]; row $? "no half-written file is left"

# ---- a tree that is not clean, at the start or at the end
dirty() { run ci; [ $rc -ne 0 ]; row $? "$1: exits non-zero"; agree no "$(head)" "$1"; }
echo x > "$repo/new.txt"; dirty "an untracked file outside the project"; rm "$repo/new.txt"
echo x > "$p/new.txt"; echo new.txt > "$repo/.git/info/exclude"; dirty "a file hidden by .git/info/exclude"; : > "$repo/.git/info/exclude"
rm "$p/new.txt"
echo x >> "$p/CLAUDE.md"; dirty "a changed file"; G add -A; dirty "a staged file"; G reset -q --hard
G config status.showUntrackedFiles no; echo x > "$p/new.txt"; dirty "an untracked file that git is set not to show"
G config --unset status.showUntrackedFiles; rm "$p/new.txt"
commit '[{"name":"leaves-a-file","run":"echo x > left.txt"}]'; dirty "a stage that leaves a file"; rm -f "$p/left.txt"
commit '[{"name":"tidies","run":"rm -f left.txt"}]'; echo x > "$p/left.txt"; dirty "a stage that removes the untracked file"
commit "$two"; sha=$(head); run ci; mv "$repo/.git/index" "$tmp/index"; echo broken > "$repo/.git/index"; run ci; mv "$tmp/index" "$repo/.git/index"
agree no "$sha" "a git that cannot read the tree, over a green record"
commit "$two"
t=$(jq '.ciStages = [{name: "easy", run: "true"}]' "$cfg") && printf '%s\n' "$t" > "$cfg"; run ci
[ $rc -ne 0 ] && ! says "easy"; row $? "stages come from the commit, not from an edited config.json"
agree no "$(head)" "an edited config.json"; G checkout -q -- .

# ---- a HEAD that moves
commit '[{"name":"commits","run":"git commit -q --allow-empty -m moved"}]'; sha=$(head)
run ci; [ $rc -ne 0 ] && [ "$(head)" != "$sha" ]; row $? "HEAD moved: exits non-zero"
agree no "$sha" "HEAD moved, the commit it started on"; agree no "$(head)" "HEAD moved, the new commit"

# ---- stages that never count
never() { commit "$2"; sha=$(head); run ci; [ $rc -ne 0 ]; row $? "$1: exits non-zero"; agree no "$sha" "$1"; }
never "no stages" '[]'; says "ciStages"; row $? "and says where to write them"
never "a stage without a command" '[{"name":"a","run":"true"},{"name":"test"}]'
never "an empty command" '[{"name":"test","run":" "}]'
never "a stage that is a plain name" '["test"]'
never "a stage with a setting it does not know" '[{"name":"test","run":"true","optional":true}]'
never "two stages of one name" '[{"name":"a","run":"true"},{"name":"a","run":"true"}]'
never "stages that are no list" '{"name":"a","run":"true"}'
never "a stage killed by a signal" '[{"name":"test","run":"kill -9 $$"}]'
never "a failure before a pipe" '[{"name":"test","run":"false | cat"}]'
never "a command that does not exist" '[{"name":"test","run":"no-such-command-here"}]'
commit "$two"; t=$(jq 'del(.ciStages)' "$cfg"); printf '%s\n' "$t" > "$cfg"; G commit -qam "no key"; run ci
[ $rc -ne 0 ]; row $? "no ciStages key: exits non-zero"; agree no "$(head)" "no ciStages key"
commit "$two"; run ci lint; [ $rc -eq 2 ]; row $? "ci takes no stage name"; agree no "$(head)" "ci with a stage name"

# ---- an interrupted run, over a green record
commit '[{"name":"slow","run":"if [ -e .ai-setup/runs/wait ]; then echo $$ > .ai-setup/runs/pid; sleep 60; fi"}]'; sha=$(head)
# start: a run that waits inside its stage. Sets pid (the pipeline) and stage (the stage's shell).
start() {
  touch "$p/.ai-setup/runs/wait"; rm -f "$p/.ai-setup/runs/pid"
  (cd "$p" && exec $cmd ci) > "$tmp/out" 2>&1 & pid=$!
  for _ in $(seq 100); do [ -s "$p/.ai-setup/runs/pid" ] && break; sleep 0.1; done
  stage=$(cat "$p/.ai-setup/runs/pid" 2>/dev/null)
}
for sig in TERM INT HUP KILL; do
  rm -f "$p/.ai-setup/runs/wait"; run ci; [ $rc -eq 0 ]; row $? "SIG$sig: green before"
  start; kill -"$sig" "$pid" 2>/dev/null; wait "$pid" 2>/dev/null; rc=$?
  [ $rc -gt 128 ]; row $? "SIG$sig: the exit code says so ($rc)"
  agree no "$sha" "SIG$sig over a green record"
  if [ "$sig" = KILL ]; then [ -z "$stage" ] || kill -- "-$stage" 2>/dev/null
  else [ -n "$stage" ] && ! kill -0 "$stage" 2>/dev/null; row $? "SIG$sig: the stage is stopped too"; fi
done
is "an unfinished record is no verdict for ai-sprint (clean is false)" jq -e '.clean == false and .ok == false' "$records/$sha.json"
# Two runs of one commit at once: the one that began first must not put its green over the later one's red.
commit '[{"name":"slow","run":"if [ ! -e .ai-setup/runs/quick ]; then echo $$ > .ai-setup/runs/pid; while [ -e .ai-setup/runs/wait ]; do sleep 0.1; done; fi"}]'; sha=$(head)
start; touch "$p/.ai-setup/runs/quick"; echo x > "$p/new.txt"; run ci; rm "$p/new.txt" "$p/.ai-setup/runs/wait"
wait "$pid"; rc=$?; agree no "$sha" "an older run that ends after a later red one"
[ $rc -ne 0 ]; row $? "and that older run exits non-zero"

# ---- a worktree, and a git that points elsewhere
commit "$two"; sha=$(head); G worktree add -q --detach "$tmp/wt"
echo x > "$repo/new.txt"; run "$tmp/wt/projects/demo" ci; [ $rc -eq 0 ]; row $? "a worktree is judged on its own tree"
agree yes "$sha" "from a worktree, recorded in the main checkout"; rm "$repo/new.txt"
git init -q "$tmp/else"
(cd "$p" && GIT_DIR="$tmp/else/.git" GIT_INDEX_FILE="$tmp/else/i" $cmd ci) > "$tmp/out" 2>&1; row $? "GIT_DIR of another repository is ignored"

# ---- what is not there says so
for sub in preview deploy "deploy --env production" "rollback --env production"; do
  run $sub; [ $rc -ne 0 ] && says "not set up"; row $? "$sub: non-zero, not set up"
done
run nonsense; [ $rc -eq 2 ] && says "usage"; row $? "an unknown command shows the usage"
run; [ $rc -eq 2 ] && says "usage"; row $? "no command shows the usage"
g=$tmp/fresh; git init -q "$g"; "$root/bin/ai-bootstrap" "$g/projects/demo" >/dev/null 2>&1
run "$g/projects/demo" ci; [ $rc -ne 0 ] && says "no commit"; row $? "before the first commit: non-zero, and says why"

# ---- bootstrap overwrites nothing
b=$tmp/mine; git init -q "$b"; mkdir -p "$b/projects/demo/scripts"; echo mine > "$b/projects/demo/scripts/pipeline.mjs"
"$root/bin/ai-bootstrap" "$b/projects/demo" > "$tmp/out" 2>&1
[ "$(cat "$b/projects/demo/scripts/pipeline.mjs")" = mine ]; row $? "a pipeline that is there is kept"
b=$tmp/own; git init -q "$b"; mkdir -p "$b/projects/demo/.ai-setup"; echo '{"ticketPrefix":"OWN"}' > "$b/projects/demo/.ai-setup/config.json"
"$root/bin/ai-bootstrap" "$b/projects/demo" > "$tmp/out" 2>&1
[ ! -e "$b/projects/demo/scripts" ] && says "skip  scripts/pipeline.mjs"; row $? "a project whose config names no starter pipeline gets none"

# ---- the templates name no stack, the texts no command
stack='next(\.?js|-)|app router|react|vue|svelte|tailwind|shadcn|typescript|vercel|postgres|mysql|sqlite|mongo|redis|drizzle|prisma|supabase|docker|podman|compose|pnpm|npm |yarn|vitest|jest|playwright|eslint|workspace_id|CLK-|localhost:|:[0-9]{4}|src/app|\.tsx'
cd "$root/templates" || exit 1
found=$(grep -rnEi "$stack" CLAUDE.md claude-environments.md claude-enforcers.md config.json classes.tsv rules pipeline)
[ -z "$found" ]; row $? "templates name no framework, database, container tool or port${found:+: $(cut -c1-120 <<<"$found")}"
missing=""; for f in CLAUDE.md config.json rules/*.md; do grep -qE '<!-- .*Yours|"//[^"]*": *"Yours' "$f" || missing="$missing $f"; done
[ -z "$missing" ]; row $? "each says where the project writes its own${missing:+; not:$missing}"
cd "$root" || exit 1
# Left out: the line of TEAM.md that explains the command, the fallback for a config without the key, and the two gate
# scripts, whose messages still name it.
found=$(grep -rnE 'pnpm (run )?pipeline' agents skills rules templates hooks bin lib |
  grep -vE '^rules/TEAM\.md:[0-9]+:The pipeline command|^bin/(ai-guard|ai-review-gate):|:-pnpm pipeline\}|"pnpm pipeline"')
[ -z "$found" ]; row $? "texts use the project's pipeline command${found:+: $(cut -c1-120 <<<"$found")}"
exit $fail
