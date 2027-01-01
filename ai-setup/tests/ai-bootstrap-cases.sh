#!/usr/bin/env bash
# A new project, from an empty repository: what ai-bootstrap writes, and the kickoff skill's commands run in order, as
# written. The plugin's folder is filled in the way Claude Code fills it in when a skill loads; no AI_SETUP_* variable is
# set. Temp repos and stubbed docker, claude, gh, pnpm and treehouse only.
set -uo pipefail
root=$(cd "$(dirname "$0")/.." && pwd -P)
skill=$root/skills/kickoff/SKILL.md
unset AI_SETUP_ROOT AI_SETUP_TICKETS AI_SETUP_PROJECT AI_SETUP_COMPLAINTS AI_SETUP_HUMAN CLAUDE_PLUGIN_ROOT
unset ${!GIT_*} BASH_ENV ENV
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.test GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.test
tmp=$(cd "$(mktemp -d)" && pwd -P); trap 'rm -rf "$tmp"' EXIT
fail=0
ok() { printf 'ok    %s\n' "$1"; }
bad() { printf 'FAIL  %s\n' "$1"; fail=1; }
is() { local label=$1; shift; if "$@" >/dev/null 2>&1; then ok "$label"; else bad "$label"; fi; }
# snapshot <dir>: every file outside .git with its checksum, and every folder.
snapshot() { (cd "$1" && find . -name .git -prune -o -type d -print -o -type f -exec cksum {} + | LC_ALL=C sort); }

mkdir -p "$tmp/bin" "$tmp/home/.local/bin"
for b in docker gh pnpm; do printf '#!/bin/sh\nexit 0\n' > "$tmp/bin/$b"; done
cat > "$tmp/bin/claude" <<'STUB'
#!/bin/sh
echo "$*" >> "$HOME/claude.calls"
case "$*" in "plugin install "*"--scope project") mkdir -p .claude; echo '{}' > .claude/settings.json ;; esac
STUB
cat > "$tmp/home/.local/bin/treehouse" <<'STUB'
#!/bin/sh
[ "$*" = init ] || exit 1
[ ! -e treehouse.toml ] || exit 1
echo 'max_trees = 16' > treehouse.toml
STUB
chmod +x "$tmp"/bin/* "$tmp/home/.local/bin/treehouse"
export HOME="$tmp/home" PATH="$tmp/bin:$PATH"

# ---- ai-bootstrap
boot() { "$root/bin/ai-bootstrap" "$1" > "$tmp/boot" 2>&1; }
b=$tmp/new; git init -q "$b"
boot "$b/projects/demo"; rc=$?
p=$b/projects/demo
[ $rc -eq 0 ] && ok "bootstrap runs in an empty repository" || bad "bootstrap (rc=$rc: $(cat "$tmp/boot"))"
for area in "$root"/templates/rules/*.md; do
  area=${area##*/}; f=$b/.claude/rules/demo-$area
  globs=$(sed -n 's/^paths: *\[\(.*\)\]$/\1/p' "$f" 2>/dev/null | tr ',' '\n' | sed 's/^ *"//; s/"$//')
  want=$(sed -n 's/^paths: *\[\(.*\)\]$/\1/p' "$root/templates/rules/$area" | tr ',' '\n' | sed 's/^ *"//; s/"$//; s|^|projects/demo/|')
  if [ -n "$want" ] && [ "$globs" = "$want" ]; then ok "rule demo-$area, every glob under the project"; else bad "rule demo-$area ($globs)"; fi
done
is "classes.tsv stub holds its format and no row" bash -c "grep -q \"^# class\" '$p/.ai-setup/classes.tsv' && ! grep -qv '^#' '$p/.ai-setup/classes.tsv'"
is "CLAUDE.md has the port table" bash -c "grep -A2 '^## Environments' '$p/CLAUDE.md' | grep -q '^| env |'"
is "CLAUDE.md has the enforcers table" bash -c "grep -A2 '^## Rules and their enforcers' '$p/CLAUDE.md' | grep -q '^| rule |'"
is "the local class list is ignored" git -C "$b" check-ignore -q projects/demo/.ai-setup/classes.local.tsv
is "node_modules is ignored" git -C "$b" check-ignore -q projects/demo/node_modules/x/index.js
is "uiScenes is off" jq -e '.uiScenes == false' "$p/.ai-setup/config.json"
is "without a remote, config.json says so" jq -e '.remote == "none"' "$p/.ai-setup/config.json"
is "and is the template otherwise" bash -c "diff <(jq -S . '$root/templates/config.json') <(jq -S 'del(.remote)' '$p/.ai-setup/config.json')"
before=$(snapshot "$b"); boot "$b/projects/demo"
if [ "$(snapshot "$b")" = "$before" ] && ! grep -q '^add ' "$tmp/boot"; then ok "a second run changes nothing"
else bad "second run: $(grep '^add ' "$tmp/boot"; diff <(echo "$before") <(snapshot "$b"))"; fi

# The templates are the ones beside the script: a variable left over from another copy of the plugin picks nothing.
b2=$tmp/other-root; git init -q "$b2"; mkdir -p "$tmp/old-plugin/templates"
if AI_SETUP_ROOT="$tmp/old-plugin" "$root/bin/ai-bootstrap" "$b2/projects/demo" > "$tmp/boot" 2>&1 && [ -f "$b2/projects/demo/.ai-setup/classes.tsv" ]; then
  ok "AI_SETUP_ROOT of another copy does not pick the templates"; else bad "another AI_SETUP_ROOT: $(tail -2 "$tmp/boot")"; fi

b2=$tmp/with-remote; git init -q "$b2"; git -C "$b2" remote add upstream "$tmp/nowhere.git"; boot "$b2/projects/demo"
is "with a remote, whatever its name, config.json is the template" cmp "$root/templates/config.json" "$b2/projects/demo/.ai-setup/config.json"

# The folder's name goes into rule files, globs and printed commands.
b2=$tmp/names; git init -q "$b2"; mkdir "$b2/there now"; before=$(snapshot "$b2")
for name in "my app" 'a"b' 'a|b' "a'b" $'a\nb' $'demo\n' 'café' "there now"; do
  boot "$b2/projects/$name"; rc=$?; [ "$name" != "there now" ] || { boot "$b2/$name"; rc=$?; }
  if [ $rc = 2 ] && grep -q 'A-Za-z0-9._-' "$tmp/boot" && [ "$(snapshot "$b2")" = "$before" ]; then ok "a folder called $(printf %q "$name") is refused, and nothing is written"
  else bad "the folder $(printf %q "$name") (rc=$rc: $(tail -2 "$tmp/boot"))"; fi
done
boot "$b2/my projects/My_app-2.0/"; rc=$?
if [ $rc = 0 ] && [ -f "$b2/.claude/rules/My_app-2.0-tests.md" ]; then ok "the path in front of the name may hold anything"; else bad "My_app-2.0 (rc=$rc: $(tail -2 "$tmp/boot"))"; fi

# The README names what is written.
readme=$root/README.md
written=$(sed -n '/^### Files it writes/,/^## /p' "$readme")
missing=""
for name in CLAUDE.md .ai-setup/config.json classes.tsv .ai-setup/personas human-required .gitignore .ai-slot-include .claude/rules/ \
            treehouse.toml .claude/settings.json Environments 'Rules and their enforcers' '`main`' '`dev`' '`testing`'; do
  grep -qF -- "$name" <<<"$written" || missing="$missing $name"
done
[ -z "$missing" ] && ok "the README names every file kickoff writes" || bad "the README does not name:$missing"
grep -qF .worktreeinclude <<<"$written" && bad "the README says .worktreeinclude is written" || ok "the README does not say .worktreeinclude is written"

# What is there is kept.
b=$tmp/mine; p=$b/projects/demo; git init -q "$b"; mkdir -p "$p/.ai-setup" "$b/.claude/rules"
printf '# Mine\nmy text' > "$p/CLAUDE.md"; printf '{"ticketPrefix":"MY"}\n' > "$p/.ai-setup/config.json"
printf '# my classes\n' > "$p/.ai-setup/classes.tsv"; printf 'my rule\n' > "$b/.claude/rules/demo-ui.md"; printf 'mine.log' > "$p/.gitignore"
boot "$p"
is "an existing CLAUDE.md keeps its text and gets the tables" bash -c "[ \"\$(head -n2 '$p/CLAUDE.md')\" = \$'# Mine\nmy text' ] && grep -qx '## Environments' '$p/CLAUDE.md' && grep -qx '## Rules and their enforcers' '$p/CLAUDE.md'"
is "an existing config, class list and rule are untouched" bash -c "[ \"\$(cat '$p/.ai-setup/config.json')\" = '{\"ticketPrefix\":\"MY\"}' ] && [ \"\$(cat '$p/.ai-setup/classes.tsv')\" = '# my classes' ] && [ \"\$(cat '$b/.claude/rules/demo-ui.md')\" = 'my rule' ]"
is "a .gitignore without a final newline keeps its last line" grep -qx 'mine.log' "$p/.gitignore"
before=$(snapshot "$b"); boot "$p"
[ "$(snapshot "$b")" = "$before" ] && ok "and a second run changes nothing there" || bad "second run over own files"
printf '## Environments (local)\nmine\n' > "$p/CLAUDE.md"; boot "$p"
[ "$(grep -c '^## Environments' "$p/CLAUDE.md")" = 1 ] && ok "a section with a longer heading counts as there" || bad "a second Environments section"

# A project at the repository root, reached through a link.
b=$tmp/flat; git init -q "$b"; ln -s "$b" "$tmp/flat-link"
boot "$tmp/flat-link"
is "at the repository root the globs stay as they are" grep -qF 'paths: ["tests/**"' "$b/.claude/rules/flat-tests.md"

# ---- the kickoff skill
blocks=$tmp/blocks; mkdir "$blocks"
awk -v dir="$blocks" '
  /^[[:space:]]*```bash$/ { n++; f = sprintf("%s/%02d", dir, n); indent = index($0, "`") - 1; inb = 1; next }
  inb && /^[[:space:]]*```$/ { inb = 0; close(f); next }
  inb { print substr($0, indent + 1) > f }' "$skill"
count=$(ls "$blocks" | wc -l | tr -d ' ')
[ "$count" -ge 5 ] && ok "the skill's commands are in bash blocks ($count)" || bad "the skill has $count bash blocks"

# A command in running text would not be run here. `pnpm pipeline` is what step 5 asks the project to build, not a
# command of the empty repository.
loose=$(awk '/^[[:space:]]*```/ { f = !f; next } !f' "$skill" | grep -o '`[^`]*`' |
  grep -E '^`("?\$\{[A-Z_]+\}/bin/|claude |git |gh |pnpm |npm |node |docker |treehouse |ai-[a-z-]+ |date |cd )' | grep -vE '^`pnpm pipeline ')
[ -z "$loose" ] && ok "no command outside a bash block" || bad "commands outside a bash block: $(tr '\n' ' ' <<<"$loose")"

# as_written <block> <repo>: the block the way the agent gets it.
as_written() {
  local code; code=$(cat "$1")
  code=${code//'${CLAUDE_PLUGIN_ROOT}'/$root}
  code=${code//'<name>'/demo}; code=${code//'<slug>'/scaffold}
  (cd "$2" && bash -euo pipefail -c "$code") 2>&1
}
# kickoff <repo>: every block in order; stops at the first that fails.
kickoff() {
  local f out
  : > "$tmp/kickoff.out"
  for f in "$blocks"/*; do
    out=$(as_written "$f" "$1") || { printf 'block %s failed:\n%s\n%s\n' "${f##*/}" "$(cat "$f")" "$out" > "$tmp/kickoff.out"; return 1; }
    printf '%s\n' "$out" >> "$tmp/kickoff.out"
  done
}
k=$tmp/kick; git init -q "$k"; : > "$HOME/claude.calls"
if kickoff "$k"; then ok "every command runs, in order, in an empty repository"; else bad "$(cat "$tmp/kickoff.out")"; fi
head=$(git -C "$k" rev-parse -q --verify main 2>/dev/null)
if [ -n "$head" ] && [ "$(git -C "$k" rev-parse -q --verify dev)" = "$head" ] && [ "$(git -C "$k" rev-parse -q --verify testing)" = "$head" ]; then
  ok "main, dev and testing start at the first commit"; else bad "branches: $(git -C "$k" branch --list 2>&1 | tr '\n' ' ')"; fi
tracked=$(git -C "$k" ls-tree -r --name-only dev 2>/dev/null)
missing=""
for f in treehouse.toml .ai-slot-include .claude/settings.json .claude/rules/demo-tests.md human-required/open/.gitkeep \
         projects/demo/CLAUDE.md projects/demo/.gitignore projects/demo/.ai-setup/config.json projects/demo/.ai-setup/classes.tsv; do
  grep -qxF "$f" <<<"$tracked" || missing="$missing $f"
done
[ -z "$missing" ] && ok "the first commit holds what kickoff wrote" || bad "not committed:$missing"
[ -n "$head" ] && [ -z "$(git -C "$k" status --porcelain)" ] && ok "nothing is left uncommitted" || bad "left over: $(git -C "$k" status --porcelain | tr '\n' ' ')"
t=$k/projects/demo/.ai-setup/tickets
is "the first ticket ID is reserved in this project's tracker" test -f "$t/APP-1-scaffold.md"
is "a UTC time with its zone is shown for log lines" grep -qE '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}Z$' "$tmp/kickoff.out"
is "the plugins are installed at project scope" bash -c "for x in ai-setup@ai-setup pstack@cursor-plugins ravn-core@ravn; do grep -qxF \"plugin install \$x --scope project\" '$HOME/claude.calls' || exit 1; done"
is "ai-classes accepts the stub" "$root/bin/ai-classes" "$t"
if kickoff "$k" && [ "$(git -C "$k" rev-parse main)" = "$head" ] && [ -z "$(git -C "$k" status --porcelain)" ]; then
  ok "running the commands again makes no second commit"; else bad "second kickoff: $(cat "$tmp/kickoff.out")"; fi

# With a remote the branches are pushed: the gates read them there.
k=$tmp/kick-remote; git init -q "$k"; git init -q --bare "$tmp/remote.git"; git -C "$k" remote add origin "$tmp/remote.git"
if kickoff "$k" && for x in main dev testing; do git -C "$tmp/remote.git" rev-parse -q --verify "$x" >/dev/null || exit 1; done; then
  ok "with a remote, the three branches are pushed"; else bad "remote: $(cat "$tmp/kickoff.out")"; fi

# Where a team already works the commit step stops with the code the skill explains, and nothing is committed or pushed
# (every such state: ai-first-commit-cases.sh).
k=$tmp/kick-team; git init -q "$k"; git -C "$k" symbolic-ref HEAD refs/heads/main; git -C "$k" commit -q --allow-empty -m one
git init -q --bare "$tmp/team.git"; git -C "$k" remote add origin "$tmp/team.git"; git -C "$k" push -q origin main main:dev
here=$(git -C "$k" for-each-ref) there=$(git -C "$tmp/team.git" for-each-ref)
if ! kickoff "$k" && grep -q 'bin/ai-first-commit' "$tmp/kickoff.out" && grep -q 'already holds work' "$tmp/kickoff.out" &&
   [ "$(git -C "$k" for-each-ref)" = "$here" ] && [ "$(git -C "$tmp/team.git" for-each-ref)" = "$there" ]; then
  ok "where a team already works: nothing committed or pushed, and the step says what to do instead"
else bad "a team's repository: $(git -C "$k" log --oneline -1 main): $(tail -5 "$tmp/kickoff.out")"; fi
missing=""
for code in $(sed -n 's/^# *\(Exit: \)\{0,1\}\([0-9]\) .*/\2/p' "$root/bin/ai-first-commit"); do
  [ "$code" = 2 ] || grep -q "^ *- \*\*$code\*\*: " "$skill" || missing="$missing $code"
done
[ -z "$missing" ] && ok "the skill says what follows each exit code of ai-first-commit" || bad "the skill does not explain exit$missing"

# Without treehouse the step says why there is no treehouse.toml, and the rest still runs.
rm "$HOME/.local/bin/treehouse"
k=$tmp/kick-bare; git init -q "$k"
if kickoff "$k" && [ ! -e "$k/treehouse.toml" ] && grep -q 'treehouse is not installed' "$tmp/kickoff.out"; then
  ok "without treehouse the step says so"; else bad "without treehouse: $(cat "$tmp/kickoff.out")"; fi
exit $fail
