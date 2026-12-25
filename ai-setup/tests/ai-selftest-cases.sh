#!/usr/bin/env bash
# ai-selftest: every check has a case that makes it fail or leaves it unchecked. It checks a small fixture plugin with
# its own copy of run-all.sh and a fake suite, never the real plugin, and `claude` is a stub. $1 is the script under test.
set -uo pipefail
src=$(cd "$(dirname "$0")/.." && pwd)
s=${1:-$src/bin/ai-selftest}
tmp=$(cd "$(mktemp -d)" && pwd -P); trap 'rm -rf "${tmp:?}"' EXIT
# Run from a git hook, a GIT_ variable would point the fixtures at the caller's repository.
unset ${!GIT_*} AI_SETUP_PROJECT BASH_ENV ENV
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null XDG_CONFIG_HOME="$tmp/xdg"
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
fail=0
ok() { if [ "$1" = 1 ]; then printf 'ok    %s\n' "$2"; else printf 'FAIL  %s: rc=%s %s\n' "$2" "$rc" "$(tr '\n' ' ' <<<"$out" | cut -c1-900)"; fail=1; fi; }

# A stub for claude: what it answers is in the file `mode` next to it.
mkdir "$tmp/stub"
cat > "$tmp/stub/claude" <<'EOF'
#!/bin/sh
d=${0%/*}; mode=$(cat "$d/mode" 2>/dev/null)
echo "$* config=${CLAUDE_CONFIG_DIR:-unset} home=$HOME quiet=${CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC:-unset}" >> "$d/log"
case "$*" in *--help) [ "$mode" = old ] || echo '  --strict    Treat warnings as errors'; exit 0 ;; esac
case "$mode" in
  invalid) echo 'x bogus: Unknown field'; echo 'Validation failed (--strict treats warnings as errors)'; exit 1 ;;
  crash) echo 'TypeError: cannot read the config'; exit 1 ;;
  *) echo 'Validation passed' ;;
esac
EOF
chmod +x "$tmp/stub/claude"
# A PATH that holds only what is linked here, to take one tool away.
mkdir "$tmp/farm"
for t in bash sh env git jq node find grep sed awk tar mktemp cat rm cp mkdir dirname basename head tail wc sort tr sleep date chmod mv ls cut; do
  p=$(command -v "$t") && ln -s "$p" "$tmp/farm/$t"
done

# The fixture: a repository with a plugin in plug/, one project, a marketplace, and origin/main at its only commit.
f=$tmp/fixture; p=$f/plug
mkdir -p "$f/projects/demo" "$f/.claude-plugin" "$p/.claude-plugin" "$p/bin" "$p/lib" "$p/hooks" "$p/templates" "$p/agents" "$p/skills/a" "$p/tests" "$p/research"
printf '{"name":"m","plugins":[]}\n' > "$f/.claude-plugin/marketplace.json"
printf 'readme\n' > "$f/projects/demo/README.md"
printf '{"name":"plug","version":"1.0.0"}\n' > "$p/.claude-plugin/plugin.json"
printf '#!/usr/bin/env bash\necho hello\n' > "$p/bin/tool"
printf '#!/usr/bin/env node\nconsole.log(1);\n' > "$p/bin/nodetool"
printf '"use strict";\nmodule.exports = 1;\n' > "$p/lib/core.cjs"
printf '#!/bin/sh\nexit 0\n' > "$p/bin/notify"
# hooks <event> <command> [<event> <command>...]: what hooks.json registers, in the plugin $h.
hooks() {
  while [ $# -gt 1 ]; do jq -n --arg e "$1" --arg c "$2" '{($e): [{hooks: [{type: "command", command: $c}]}]}'; shift 2; done |
    jq -s '{hooks: add}' > "$h/hooks/hooks.json"
}
root_var='${CLAUDE_PLUGIN_ROOT}'
h=$p; hooks PreToolUse "\"$root_var/bin/tool\"" Notification "\"$root_var/bin/notify\" --quiet"
printf '{"a":1}\n' > "$p/templates/config.json"
printf 'an agent of a demonstration\n' > "$p/agents/a.md"
printf 'a skill\n' > "$p/skills/a/SKILL.md"
# Research material is not part of the plugin's code.
printf 'if then fi (\n' > "$p/research/broken.sh"
cp "$src/bin/_ai-lib.sh" "$p/bin/"; cp "$src/tests/run-all.sh" "$p/tests/"
printf '#!/usr/bin/env bash\necho "ok    one"\n' > "$p/tests/one-cases.sh"
chmod +x "$p/bin/tool" "$p/bin/nodetool" "$p/bin/notify" "$p/tests/run-all.sh"
git init -q -b main "$f"; git -C "$f" add -A; git -C "$f" commit -qm base; git -C "$f" update-ref refs/remotes/origin/main HEAD

n=0 rc=0 out=""
# fresh: a new copy of the fixture in $r (repository) and $q (plugin), and the stub answering as usual.
fresh() { n=$((n + 1)); r=$tmp/r$n; q=$r/plug; cp -R "$f" "$r"; echo pass > "$tmp/stub/mode"; : > "$tmp/stub/log"; }
# run [args...] <plugin folder>; `quick` leaves the suites out.
settle() { git -C "$r" add -A; git -C "$r" commit -qm s; git -C "$r" update-ref refs/remotes/origin/main HEAD; }
run() { out=$(PATH="${path:-$tmp/stub:$PATH}" "$s" "$@" 2>&1); rc=$?; }
quick() { run --no-suites "${1:-$q}"; }
line() { grep -E "^$1  $2" <<<"$out" >/dev/null; }
advice() { grep -A1 -E "^$1  $2" <<<"$out" | grep -q '^      do: .'; }
# bad <check> <label>: that check is a problem with advice, and the run exits 1.
bad() { ok "$([ $rc = 1 ] && line FAIL "$1" && ! line PASS "$1" && advice FAIL "$1" && echo 1)" "$2"; }
# unchecked <check> <label> [exit]: that check is not checked with advice, never PASS.
unchecked() { ok "$([ $rc = "${3:-2}" ] && line SKIP "$1[^:]*: not checked" && ! line PASS "$1" && advice SKIP "$1" && echo 1)" "$2"; }

# --- a sound plugin
fresh; run "$q"
ok "$([ $rc = 0 ] && [ "$(grep -c '^PASS' <<<"$out")" = 10 ] && ! grep -qE '^(FAIL|SKIP)' <<<"$out" && echo 1)" "a sound plugin: 10 PASS lines and exit 0"
ok "$([ "$(grep -c 'validate --strict' "$tmp/stub/log")" = 2 ] && grep -q "validate --strict $r config=" "$tmp/stub/log" && echo 1)" "claude validates the plugin and the marketplace"
ok "$([ -s "$tmp/stub/log" ] && ! grep -vE ' config=(.*)/claude home=(.*)/claude quiet=1$' "$tmp/stub/log" | grep -q . && ! grep -qF "home=$HOME " "$tmp/stub/log" && echo 1)" "claude gets a throwaway config folder and no non-essential traffic"
fresh; mkdir "$r/t"; snapshot() { (cd "$r" && find . -type f -not -path './t/*' -exec cksum {} + | LC_ALL=C sort); }
before=$(snapshot)
out=$(TMPDIR="$r/t" PATH="$tmp/stub:$PATH" "$s" "$q" 2>&1); rc=$?
ok "$([ $rc = 0 ] && [ "$(snapshot)" = "$before" ] && [ -z "$(ls -A "$r/t")" ] && [ ! -e "$r/human-required" ] && [ -z "$(git -C "$r" status --porcelain)" ] && echo 1)" "nothing is written into the checkout, and the temp folder is removed"
# A copy that opens one of these fails: they cannot be read.
fresh; for e in "$q/.env" "$q/bin/.env.local" "$q/templates/.env.json"; do echo 'MARKER=never-read' > "$e"; chmod 000 "$e"; done; run "$q"
ok "$([ $rc = 0 ] && ! grep -qiE 'never-read|denied|\.env' <<<"$out" && echo 1)" "env files are neither opened nor mentioned"

# --- script syntax
fresh; printf '#!/usr/bin/env bash\nif true; then\n' > "$q/bin/tool"; run "$q"
bad 'shell syntax' "a shell script that bash cannot parse"
ok "$(line PASS 'node syntax' && line PASS 'JSON files' && line PASS 'case suites' && [[ "$out" == *bin/tool* ]] && echo 1)" "the other checks still run, and the file is named"
fresh; printf 'if true; then\n' > "$q/tests/two-cases.sh"; quick
bad 'shell syntax' "a case script that bash cannot parse"
fresh; printf 'const = ;\n' > "$q/lib/core.cjs"; quick
bad 'node syntax' "a node module that node cannot parse"
fresh; printf '#!/usr/bin/env node\n}{\n' > "$q/bin/nodetool"; quick
bad 'node syntax' "a node script without an extension"

fresh; rm -rf "$r/.git"; chmod 000 "$q/bin/nodetool"; run "$q"
unchecked 'shell syntax' "a script that cannot be read"
ok "$(line SKIP 'case suites: not checked' && ! line PASS 'JSON files' && echo 1)" "nor are the other checks that need every file"

# --- JSON
for x in "templates/config.json {bad" "hooks/hooks.json " "templates/config.json 1,2"; do
  fresh; printf '%s' "${x#* }" > "$q/${x%% *}"; quick
  bad 'JSON files' "${x%% *} holding '${x#* }'"
done
fresh; echo '{' > "$r/.claude-plugin/marketplace.json"; quick
bad 'JSON files' "a marketplace file that does not parse"
fresh; printf '{\n  "a": 1,\n  oops\n}\n' > "$q/templates/config.json"; quick
ok "$([[ "$out" == *"templates/config.json: "*"parse error"*"at line 3, column "* ]] && echo 1)" "the parser's message and line are shown"
for x in "0:" "2:{} {}"; do
  fresh; printf '%s' "${x#*:}" > "$q/templates/config.json"; quick
  ok "$([[ "$out" == *"templates/config.json: holds ${x%%:*} JSON values"* ]] && echo 1)" "a file that parses but holds ${x%%:*} values says so"
done

# --- the scripts hooks.json registers, whatever the event
fresh; rm "$q/bin/notify"; quick
bad 'hook scripts' "a Notification hook whose script is gone"
ok "$([[ "$out" == *"Notification: bin/notify"* ]] && echo 1)" "and the event and the script are named"
fresh; chmod -x "$q/bin/tool"; quick
bad 'hook scripts' "a hook script that is not executable"
ok "$([[ "$out" == *"not executable"* ]] && echo 1)" "and it is said so"
fresh; rm "$q/bin/notify"; ln -s nowhere "$q/bin/notify"; quick
bad 'hook scripts' "a hook script that links to nothing"
fresh; h=$q; hooks PreToolUse "\"$root_var/bin/tool\"" SomeLaterEvent "$root_var/bin/absent"; quick
bad 'hook scripts' "an event this script has never heard of"
fresh; rm "$q/hooks/hooks.json"; quick
bad 'hook scripts' "no hooks.json"
fresh; echo '{"hooks":{}}' > "$q/hooks/hooks.json"; quick
bad 'hook scripts' "a hooks.json that registers nothing"
fresh; h=$q; hooks PreToolUse 'npx some-guard'; settle; quick
unchecked 'hook scripts' "a command that names no file of the plugin"
fresh; path=$tmp/farm; rm "$tmp/farm/jq"; quick; unset path; ln -s "$(command -v jq)" "$tmp/farm/jq"
unchecked 'hook scripts' "no jq: the hooks are not checked"

# --- agents run the scripts in bin/ by path, whether a hook runs them or not
fresh; chmod -x "$q/bin/nodetool"; settle; quick
bad 'run permission' "a script in bin/ that no hook runs and that is not executable"
ok "$([[ "$out" == *"bin/nodetool is not executable"* ]] && line PASS 'hook scripts' && echo 1)" "and it is named"
# Sourced libraries (_*) have no run permission; nor has what a file manager leaves behind.
fresh; chmod -x "$q/bin/_ai-lib.sh"; : > "$q/bin/.DS_Store"; settle; quick
ok "$(line PASS 'run permission in bin/ \(3 files\)' && echo 1)" "a library named _* and a dot file need none"

# --- claude plugin validate
fresh; echo invalid > "$tmp/stub/mode"; quick
bad 'claude plugin validate' "validation fails"
ok "$([[ "$out" == *"Unknown field"* ]] && echo 1)" "and what claude said is shown"
fresh; echo crash > "$tmp/stub/mode"; quick
unchecked 'claude plugin validate' "claude fails without a verdict"
fresh; echo old > "$tmp/stub/mode"; quick
unchecked 'claude plugin validate' "a claude without validate --strict"
fresh; path=$tmp/farm quick; unset path
unchecked 'claude plugin validate' "no claude CLI"

# --- the version
fresh; echo more >> "$q/agents/a.md"; quick
bad 'version' "an uncommitted change with the version of origin/main"
git -C "$r" commit -qam c; quick
bad 'version' "a committed change with the version of origin/main"
fresh; echo new > "$q/agents/new.md"; quick
bad 'version' "an untracked file"
fresh; echo more >> "$q/agents/a.md"; echo '{"name":"plug","version":"1.0.1"}' > "$q/.claude-plugin/plugin.json"; quick
ok "$(line PASS 'version' && echo 1)" "a change with a raised version passes"
# origin/main moved on after this branch left it: a change here may still reach it without a raise.
version() { printf '{"name":"plug","version":"%s"}\n' "$1" > "$q/.claude-plugin/plugin.json"; }
fresh; version 1.0.2; settle; version 1.0.0; echo more >> "$q/agents/a.md"; quick
unchecked 'version' "a branch behind origin/main's version"
fresh; version 1.0.9; settle; version 1.0.10; quick
ok "$(line PASS 'version' && echo 1)" "versions compare as numbers"
fresh; echo x >> "$r/projects/demo/README.md"; quick
ok "$(line PASS 'version' && echo 1)" "a change outside the plugin needs no version"
fresh; echo note > "$q/research/note.md"; quick
ok "$(line PASS 'version' && echo 1)" "research material needs no version"
fresh; echo more >> "$q/agents/a.md"; run --version-later --no-suites "$q"
unchecked 'version' "--version-later, when the batch raises the version"
ok "$([[ "$out" == *"the batch raises it"* ]] && echo 1)" "and it says who raises it"
run --no-suites --version-later "$q"
unchecked 'version' "the two options in either order"
fresh; git -C "$r" update-ref -d refs/remotes/origin/main; quick
unchecked 'version' "no origin/main"
fresh; rm -rf "$r/.git"; quick
unchecked 'version' "a copy that git does not track, such as an installed one"
ok "$(line SKIP 'project names: not checked' && line PASS 'local paths' && echo 1)" "an installed copy has no project names to compare"

# --- local paths and project names
# (built from parts, so that this file holds no such path itself)
home="/ho""me/someone" users="/Us""ers/someone"
fresh; echo "see $users/notes" >> "$q/agents/a.md"; quick
bad 'local paths' "a home folder path in agents/"
ok "$([[ "$out" == *"agents/a.md:2:"* ]] && echo 1)" "and it is named with its line"
fresh; printf '{"a":"%s"}\n' "$home" > "$q/templates/config.json"; quick
bad 'local paths' "a home folder path in templates/"
for d in bin hooks skills; do
  fresh; echo "# $home" >> "$q/$d/x.txt"; quick
  bad 'local paths' "a home folder path in $d/"
done
fresh; echo 'work on Demo first' >> "$q/skills/a/SKILL.md"; quick
bad 'project names' "a project's name, in any case"
allow() { printf '%b\n' "$@" > "$q/lib/selftest-allow.tsv"; }
fresh; echo "see $users/notes" >> "$q/agents/a.md"; echo 'such as projects/demo' >> "$q/bin/tool"
allow '# file\ttext\treason' "agents/a.md\t$users/notes\tan example in prose" 'bin/tool\tsuch as\tan example'; quick
ok "$(line PASS 'local paths' && line PASS 'project names' && echo 1)" "an allowlist entry with a reason excuses its line"
echo 'demo again' >> "$q/bin/tool"; quick
bad 'project names' "but no other line of the file"
fresh; echo "see $users/notes" >> "$q/agents/a.md"; allow "agents/a.md\t$users"; quick
bad 'local paths' "an allowlist entry without a reason excuses nothing"
fresh; allow 'agents/a.md\tx'; quick
bad 'local paths' "an allowlist entry without a reason is itself a problem"
fresh; rm -rf "$r/projects"; quick
unchecked 'project names' "a repository without projects/"

# --- the case suites
# A suite that reads an old commit, and fails if the copy could push anywhere.
old=$(git -C "$f" rev-parse HEAD)
reads_history() {
  printf '#!/usr/bin/env bash\n# ai-selftest: needs-history\nd=$(dirname "$0")\ngit -C "$d" cat-file -e %s && [ -z "$(git -C "$d" remote)" ] && echo "ok    old" || { echo "FAIL  no history, or a remote"; exit 1; }\n' "$old" > "$q/tests/old-cases.sh"
}
fresh; reads_history; settle; run "$q"
ok "$([ $rc = 0 ] && line PASS 'case suites \(2 suites\)' && echo 1)" "in a checkout a suite can read its history, and the copy has no remote"
fresh; reads_history; rm -rf "$r/.git"; run "$q"
unchecked 'case suites' "a suite that needs history, in a copy without one"
ok "$([[ "$out" == *old-cases.sh* && "$out" == *"other 1 suites passed"* ]] && echo 1)" "it is named, and the others ran"
fresh; reads_history; settle; git -C "$r" rev-parse HEAD > "$r/.git/shallow"; run "$q"
unchecked 'case suites' "a suite that needs history, in a shallow clone"
fresh; reads_history; echo 'echo "FAIL  two is broken"' > "$q/tests/two-cases.sh"; rm -rf "$r/.git"; run "$q"
bad 'case suites' "a suite that could not run does not hide a failed one"
fresh; printf 'echo "ok    two"\necho "FAIL  two is broken"\nexit 1\n' > "$q/tests/two-cases.sh"; run "$q"
bad 'case suites' "a failing suite"
ok "$([[ "$out" == *"two is broken"* ]] && echo 1)" "and its FAIL line is shown"
for x in two three; do printf 'for i in $(seq 40); do echo "FAIL  %s-$i"; done\nexit 1\n' $x > "$q/tests/$x-cases.sh"; done; run "$q"
ok "$([[ "$out" == *"FAIL  two-cases.sh"* && "$out" == *"FAIL  three-cases.sh"* ]] && echo 1)" "a failing suite is named after another printed 40 FAIL lines"
for x in two three four; do printf 'echo "ok    %s"\nfor i in $(seq 40); do echo more; done\necho "FAIL  %s is broken"\nexit 1\n' $x $x > "$q/tests/$x-cases.sh"; done; run "$q"
ok "$([[ "$out" == *"two is broken"* && "$out" == *"three is broken"* && "$out" == *"four is broken"* ]] && echo 1)" "every failing suite is named, however much each printed"
fresh; printf 'echo "ok    two"\nkill -TERM $$\n' > "$q/tests/two-cases.sh"; settle; run "$q"
unchecked 'case suites' "a suite stopped from outside has no result"
fresh; printf 'echo "ok    two"\nkill -TERM $$\n' > "$q/tests/two-cases.sh"; echo 'echo "FAIL  three"' > "$q/tests/three-cases.sh"; run "$q"
bad 'case suites' "a stopped suite does not hide a failed one"
fresh; echo 'exit 9' > "$q/tests/run-all.sh"; settle; run "$q"
unchecked 'case suites' "a runner that cannot start"
fresh; rm "$q/tests/run-all.sh"; settle; run "$q"
unchecked 'case suites' "a folder without run-all.sh"
fresh; quick
unchecked 'case suites' "--no-suites"
fresh; path=$tmp/farm; rm "$tmp/farm/jq"; run "$q"
unchecked 'JSON files' "no jq: JSON files are not checked"
ok "$(line SKIP 'case suites: not checked' && line SKIP 'version[^:]*: not checked' && echo 1)" "no jq: nor the suites and the version"
ln -s "$(command -v jq)" "$tmp/farm/jq"; rm "$tmp/farm/node"; run "$q"
unchecked 'node syntax' "no node: node syntax is not checked"
ok "$(line SKIP 'case suites: not checked' && echo 1)" "no node: nor the suites"
unset path

# --- without git: nothing claims to have looked where it did not
fresh; path=$tmp/farm; rm "$tmp/farm/git"; quick
unchecked 'project names' "no git"
ok "$([[ "$out" == *"git is not installed"* ]] && ! grep -q 'does not track' <<<"$out" && echo 1)" "no git: the copy is not called untracked"
echo '{' > "$r/.claude-plugin/marketplace.json"; quick
bad 'JSON files' "no git: the marketplace file beside the plugin is still read"
unset path; ln -s "$(command -v git)" "$tmp/farm/git"

# --- run from a git hook, where git names the caller's index: staged work survives
fresh; w=$tmp/linked$n; git -C "$r" worktree add -q "$w" -b side
printf '#!/bin/sh\nPATH="%s:$PATH" "%s" "%s" > "%s" 2>&1\nexit 0\n' "$tmp/stub" "$s" "$w/plug" "$tmp/hook$n.out" > "$r/.git/hooks/pre-commit"
chmod +x "$r/.git/hooks/pre-commit"
echo staged > "$w/staged.txt"; git -C "$w" add staged.txt
committed=$(git -C "$w" commit -qm staged 2>&1); rc=$?; out="$committed $(cat "$tmp/hook$n.out")"
ok "$([ $rc = 0 ] && grep -q '^PASS  case suites' <<<"$(cat "$tmp/hook$n.out")" && [ "$(git -C "$w" show --name-only --format= HEAD)" = staged.txt ] && [ -z "$(git -C "$w" status --porcelain)" ] && echo 1)" "a pre-commit hook in a linked worktree: the commit holds the staged file only"

# --- wrong use
run --nope "$q"; ok "$([ $rc = 64 ] && echo 1)" "an unknown option: exit 64"
run "$tmp/farm"; ok "$([ $rc = 64 ] && ! grep -q '^PASS' <<<"$out" && echo 1)" "a folder that is no plugin: exit 64"
exit $fail
