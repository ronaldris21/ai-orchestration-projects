#!/usr/bin/env bash
# ai-first-commit: the first commit and the branches main, dev and testing, only in a new repository. Every refusal
# leaves the refs (here and on the bare origin), the index and the working tree as they were. Temp repos only; the
# remotes are bare folders beside them, and every env file holds a dummy.
set -uo pipefail
root=$(cd "$(dirname "$0")/.." && pwd -P)
unset ${!AI_SETUP_*} ${!GIT_*} CLAUDE_PLUGIN_ROOT BASH_ENV ENV
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.test GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.test
tmp=$(cd "$(mktemp -d)" && pwd -P); trap 'rm -rf "$tmp"' EXIT
fail=0
ok() { printf 'ok    %s\n' "$1"; }
bad() { printf 'FAIL  %s\n' "$1"; fail=1; }
check() { local label=$1; shift; if "$@" >/dev/null 2>&1; then ok "$label"; else bad "$label: $(tail -4 "$tmp/out" | tr '\n' '|')"; fi; }

# ---- fixtures: $r the repository, $o its bare origin
n=0
fresh() { n=$((n + 1)); r=$tmp/r$n o=$tmp/o$n.git; git init -q --bare "$o"; }
setup() { "$root/bin/ai-bootstrap" "$r/projects/demo" >/dev/null 2>&1; mkdir -p "$r/.claude"; echo '{}' > "$r/.claude/settings.json"; }
# new: an empty repository that kickoff has set up, with an empty origin.
new() { fresh; git init -q "$r"; git -C "$r" remote add origin "$o"; setup; }
# save <repo> <file>: commits that file, with a line more.
save() { mkdir -p "$(dirname "$1/$2")"; echo x >> "$1/$2"; git -C "$1" add -- "$2"; git -C "$1" commit -q -m "add $2"; }
# team [branch]: a clone of an origin with one commit on main (or on that branch), and kickoff's files on top.
team() {
  local b=${1:-main}; fresh; git init -q "$tmp/seed$n"; git -C "$tmp/seed$n" symbolic-ref HEAD "refs/heads/$b"
  save "$tmp/seed$n" README.md; git -C "$tmp/seed$n" push -q "$o" "$b"; git -C "$o" symbolic-ref HEAD "refs/heads/$b"
  git clone -q "$o" "$r"; setup
}
run() { (cd "$r" && "$root/bin/ai-first-commit" projects/demo) > "$tmp/out" 2>&1; }
refs() { git -C "$1" for-each-ref --format='%(refname) %(objectname)'; }
state() {
  git -C "$r" symbolic-ref -q HEAD; refs "$r"; echo "-- origin"; refs "$o"; echo "-- index"; git -C "$r" ls-files -s
  echo "-- files"; (cd "$r" && find . -name .git -prune -o -type d -print -o -type l -print -o -type f -exec cksum {} + | LC_ALL=C sort)
}
# refuses <code> <label> <text...>: that exit code, every text in the output, and nothing changed.
refuses() {
  local want=$1 label=$2 before rc t; shift 2
  before=$(state); run; rc=$?
  [ "$rc" = "$want" ] || { bad "$label: exit $rc, not $want: $(tail -4 "$tmp/out" | tr '\n' '|')"; return; }
  [ "$(state)" = "$before" ] || { bad "$label: changed $(diff <(echo "$before") <(state) | head -5 | tr '\n' '|')"; return; }
  for t; do grep -qF -- "$t" "$tmp/out" || { bad "$label: does not say '$t': $(tr '\n' '|' < "$tmp/out")"; return; }; done
  ok "$label"
}
# three <repo>: main, dev and testing are there, at one commit, and nothing else is.
three() { [ "$(git -C "$1" for-each-ref --format='%(refname:short)' refs/heads | tr '\n' ' ')" = "dev main testing " ] && [ "$(git -C "$1" for-each-ref --format='%(objectname)' refs/heads | sort -u | wc -l | tr -d ' ')" = 1 ]; }
one_commit() { [ "$(git -C "$r" rev-list --all --count)" = 1 ]; }
holds() { git -C "$r" ls-tree -r -z --name-only main | tr '\0\n' '\n?' | grep -qxF -- "$1"; }
lacks() { ! holds "$1"; }
# lines <text> <line...>: every one of them is a line of the text, or the end of one.
lines() { local t=$1 f; shift; for f; do grep -qE "(^| )$f\$" <<<"$t" || return 1; done; }

# ---- a new repository
new; mkdir -p "$r/projects/demo/my dir"; echo x > "$r/projects/demo/my dir/two
lines.txt"; echo x > "$r/projects/demo/.env.example"; echo x > "$r/projects/demo/.env.sample"; git -C "$r" add -f projects/demo/.env.sample
echo dummy > "$r/projects/demo/.env.local"; run; rc=$?
check "a new repository: exit 0" [ $rc = 0 ]
check "one commit, and main, dev and testing at it" eval 'one_commit && three "$r"'
check "the three branches are on origin" three "$o"
check "main is checked out and follows origin/main" eval '[ "$(git -C "$r" symbolic-ref HEAD)" = refs/heads/main ] && [ "$(git -C "$r" rev-parse --abbrev-ref main@{u})" = origin/main ]'
check "nothing is left uncommitted" [ -z "$(git -C "$r" status --porcelain)" ]
check "a name with a space and a newline is committed" holds "projects/demo/my dir/two?lines.txt"
check ".env.example and .env.sample may be committed" eval 'holds projects/demo/.env.example && holds projects/demo/.env.sample'
check "an ignored env file stays out" lacks projects/demo/.env.local
before=$(state); run; rc=$?
check "a second run: exit 0, nothing changed" eval '[ $rc = 0 ] && [ "$(state)" = "$before" ]'
echo more >> "$r/projects/demo/CLAUDE.md"; before=$(state); run; rc=$?
check "a second run commits no later change, and names it" eval '[ $rc = 0 ] && [ "$(state)" = "$before" ] && grep -qF projects/demo/CLAUDE.md "$tmp/out"'

fresh; git init -q "$r"; setup; run; rc=$?
check "without a remote: the commit and the branches, and it says that nothing was pushed" eval '[ $rc = 0 ] && three "$r" && grep -q "not pushed" "$tmp/out"'
fresh; git clone -q "$o" "$r" 2>/dev/null; setup; run; rc=$?
check "a clone of an empty repository is new" eval '[ $rc = 0 ] && three "$o"'
fresh; git init -q "$r"; git -C "$r" remote add upstream "$o"; setup; run; rc=$?
check "a remote that is not called origin gets nothing" eval '[ $rc = 0 ] && three "$r" && [ -z "$(refs "$o")" ] && grep -q "not pushed" "$tmp/out"'
new; (cd "$r/projects" && "$root/bin/ai-first-commit" demo) > "$tmp/out" 2>&1; rc=$?
check "it finds the repository root from a folder below it" eval '[ $rc = 0 ] && holds .ai-slot-include'

# ---- a stopped run is finished by the next one
new; printf '#!/bin/sh\n[ "$1" != refs/heads/dev ]\n' > "$o/hooks/update"; chmod +x "$o/hooks/update"; run; rc=$?
check "origin refuses one branch: exit 1, and none of the three is there" eval '[ $rc = 1 ] && three "$r" && [ -z "$(refs "$o")" ]'
sha=$(git -C "$r" rev-parse main); rm "$o/hooks/update"; run; rc=$?
check "stopped between commit and push: the next run pushes that commit" eval '[ $rc = 0 ] && three "$o" && [ "$(git -C "$o" rev-parse dev)" = "$sha" ]'
new; run; for b in main dev testing; do git -C "$o" update-ref -d "refs/heads/$b"; done; git -C "$r" fetch -q --prune origin; git -C "$r" branch -q -D dev testing; run; rc=$?
check "stopped between commit and branches: the next run makes them and pushes" eval '[ $rc = 0 ] && one_commit && three "$r" && three "$o"'
new; printf '#!/bin/sh\nexit 1\n' > "$r/.git/hooks/pre-commit"; chmod +x "$r/.git/hooks/pre-commit"; run; rc=$?
check "the commit fails: exit 1, no branch, nothing pushed" eval '[ $rc = 1 ] && [ -z "$(refs "$r")$(refs "$o")" ]'
rm "$r/.git/hooks/pre-commit"; run; rc=$?
check "and the next run does it all" eval '[ $rc = 0 ] && three "$o"'
new; echo x > "$r/notes.txt"; printf '#!/bin/sh\ngit add notes.txt\n' > "$r/.git/hooks/pre-commit"; chmod +x "$r/.git/hooks/pre-commit"; run; rc=$?
check "a git hook adds a file to the commit: exit 1, nothing pushed" eval '[ $rc = 1 ] && [ -z "$(refs "$o")" ]'

# ---- a repository that already holds work: exit 3, and the way by a branch and a PR
team; git -C "$r" checkout -q -b feature; save "$r" wip.txt; git -C "$r" branch -q -D main
refuses 3 "a clone with only a feature branch" "already holds work" "pull request" "dev and testing"
team; git -C "$tmp/seed$n" push -q "$o" main:dev
refuses 3 "origin/dev is there but was not fetched" "already holds work"
team; git -C "$tmp/seed$n" push -q "$o" main:dev; git -C "$r" fetch -q
refuses 3 "dev on origin, fetched" "already holds work"
team; git -C "$r" checkout -q -b feature; save "$r" wip.txt
refuses 3 "a feature branch is checked out beside main" "already holds work"
team; git -C "$r" branch dev; git -C "$r" branch testing; git -C "$r" checkout -q dev; save "$r" private.txt
refuses 3 "a dev that is only local, with an origin" "already holds work"
fresh; git init -q "$r"; save "$r" a.txt; git -C "$r" branch dev; setup
refuses 3 "a dev that is only local, without a remote" "already holds work"
team; git -C "$tmp/seed$n" push -q "$o" main:testing; git -C "$r" fetch -q; save "$r" a.txt
refuses 3 "unpushed commits on main, and testing without dev" "already holds work"
team master
refuses 3 "the default branch is master" "already holds work"
team; echo mine > "$r/staged.txt"; git -C "$r" add staged.txt; echo mine > "$r/projects/demo/mine.txt"; echo mine >> "$r/README.md"
refuses 3 "work lying around, staged, changed and untracked" "already holds work"
team
refuses 3 "a repository whose only commit is a README" "already holds work"
fresh; git init -q "$r"; save "$r" README.md; setup
refuses 3 "only a README, without a remote" "already holds work"
team; git clone -q "$o" "$r.x"; rm -rf "$r"; git init -q "$r"; git -C "$r" remote add origin "$o"; setup
refuses 3 "no commit here, but origin has one that was not fetched" "origin" "main"
git -C "$r" fetch -q
refuses 3 "no commit here, and origin's was fetched" "already holds work"
team; rm -rf "$r"; git init -q "$r"; setup; run; git -C "$r" remote add origin "$o"
refuses 3 "the setup commit is here, and the origin added later holds work" "already holds work" "git cherry-pick $(git -C "$r" rev-parse main)"
team; new; git -C "$r" remote add backup "$tmp/o$((n - 1)).git"
refuses 3 "the second remote holds work" "backup"
new; git -C "$r" config remote.origin.pushurl "$tmp/o$((n - 2)).git"
refuses 3 "origin's push address holds work" "origin"
fresh; git init -q "$r"; save "$r" a.txt; git -C "$r" branch dev; git -C "$r" checkout -q --orphan clean; git -C "$r" rm -q -r --cached . ; setup
refuses 3 "a branch without commits beside a private dev" "refs/heads/dev"
new; run; git -C "$r" checkout -q -b t/APP-1; save "$r" projects/demo/a.txt
refuses 3 "the team has started after kickoff" "already holds work"
new; run; git clone -q "$o" "$tmp/mate$n"; git -C "$tmp/mate$n" checkout -q dev; save "$tmp/mate$n" a.txt; git -C "$tmp/mate$n" push -q origin dev
refuses 3 "a teammate has moved dev on origin" "dev"
new; save "$r" README.md; git -C "$r" commit -q --amend -m "chore: set up ai-setup for demo"
refuses 3 "another commit under the script's own subject" "already holds work"
new; run; git -C "$r" commit -q --allow-empty -m "chore: set up ai-setup for demo"; git clone -q --depth 1 "file://$r" "$tmp/shallow$n"; r=$tmp/shallow$n
git -C "$r" remote remove origin
refuses 3 "a shallow clone, which shows one commit of several" "shallow"
new; run; (cd "$r" && "$root/bin/ai-bootstrap" projects/two >/dev/null 2>&1); before=$(state)
(cd "$r" && "$root/bin/ai-first-commit" projects/two) > "$tmp/out" 2>&1; rc=$?
check "a second project in the same repository: exit 3, nothing changed" eval '[ $rc = 3 ] && [ "$(state)" = "$before" ]'

# ---- a remote that does not answer
new; git -C "$r" remote set-url origin "$tmp/none.git"
refuses 4 "origin does not answer" "origin" "did not answer"
new; git -C "$r" remote add backup "$tmp/none.git"
refuses 4 "another remote does not answer" "backup" "did not answer"
new; git -C "$r" config remote.origin.url "https://user:dummy-token@127.0.0.1:1/x.git"
refuses 4 "an address with a token does not answer" "did not answer"
check "and the token is not printed" eval '! grep -q dummy-token "$tmp/out"'

# ---- something else staged
new; echo mine > "$r/my notes.txt"; git -C "$r" add "my notes.txt"
refuses 4 "another file is staged" "notes.txt"
new; echo mine > "$r/a
b"; git -C "$r" add .
refuses 4 "a staged name with a newline" 'a\nb'
new; echo mine > "$r/.claude/rules/mine.md"; echo mine > "$r/notes.txt"; echo mine > "$r/.claude/agents.md"; run; rc=$?
check "untracked work outside kickoff's files stays out, and is named" eval '[ $rc = 0 ] && lacks notes.txt && lacks .claude/rules/mine.md && lacks .claude/agents.md && grep -qF notes.txt "$tmp/out" && grep -qF .claude/rules/mine.md "$tmp/out"'

# ---- env files: named, never committed
for f in .env .env.local .envrc prod.env projects/demo/.env.testing projects/demo/.env.d.ts projects/demo/web/.env projects/demo/web/prod.env human-required/open/.env.prod \
         ".env.local/a.txt" "projects/demo/my dir/.env.local"; do
  new; mkdir -p "$(dirname "$r/$f")"; echo dummy > "$r/$f"; git -C "$r" add -f -- "$f"
  refuses 4 "staged env file $f" "env file" "$(printf '%q' "$f")"
done
new; mkdir "$r/projects/demo/web"; echo '!.env.local' > "$r/projects/demo/web/.gitignore"; echo dummy-nested > "$r/projects/demo/web/.env.local"
refuses 4 "an env file that a nested .gitignore lets through" "projects/demo/web/.env.local"
check "and it was not read into the repository" eval '! git -C "$r" cat-file -e "$(echo dummy-nested | git hash-object --stdin)"'
new; echo dummy > "$r/projects/demo/prod.env"
refuses 4 "an env file that no ignore rule names" "projects/demo/prod.env"
new; mkdir "$r/projects/demo/a
b"; echo dummy > "$r/projects/demo/a
b/prod.env"
refuses 4 "an env file in a folder with a newline in its name" 'a\nb/prod.env'
new; run; for b in main dev testing; do git -C "$o" update-ref -d "refs/heads/$b"; done; git -C "$r" fetch -q --prune origin; git -C "$r" branch -q -D dev testing
echo dummy > "$r/projects/demo/prod.env"; git -C "$r" add -f projects/demo/prod.env; git -C "$r" commit -q --amend --no-edit
refuses 4 "an env file added to the script's own commit" "projects/demo/prod.env"

# ---- key files and env names with a suffix: the same list, whatever the letter case
keys=(id_rsa id_dsa id_ecdsa id_ed25519 server.pem service.key cert.p12 cert.pfx credentials.json .npmrc .netrc prod.env.local prod.env.bak prod.env.js up/ID_RSA up/Server.PEM up/Prod.Env.Local)
for where in projects/demo human-required/open; do
  new; mkdir -p "$r/$where/up"; for f in "${keys[@]}"; do echo dummy > "$r/$where/$f"; done
  refuses 4 "key files and env names with a suffix in $where" .npmrc "pull request" "${keys[@]/#/$where/}"
done
new; mkdir "$r/up"; for f in "${keys[@]}"; do echo dummy > "$r/$f"; git -C "$r" add -- "$f"; done
refuses 4 "the same, staged at the root" "${keys[@]}"
for f in "${keys[@]}"; do
  new; mkdir -p "$r/projects/demo/up"; echo dummy > "$r/projects/demo/$f"; run; rc=$?
  check "$f alone is refused" eval '[ $rc = 4 ] && [ -z "$(refs "$r")$(refs "$o")" ]'
done
alike=(projects/demo/{id_rsa.pub,prod.env.example,next-env.d.ts,process.env.d.ts,test.env.ts,monkey.ts,keys.json})
new; for f in "${alike[@]}"; do echo x > "$r/$f"; done; run; rc=$?
check "names that only look alike are committed" eval '[ $rc = 0 ] && lines "$(git -C "$r" ls-tree -r --name-only main)" "${alike[@]}"'
check "and listed before the push" lines "$(sed '/new branch/,$d' "$tmp/out")" "${alike[@]}"
check "what kickoff wrote is not in that list" eval '! grep -qE "CLAUDE.md|demo-tests.md" "$tmp/out"'

# ---- the steps printed with exit 3, run as they are printed
# printed <branch>: runs them in $r; only the placeholder is filled in.
printed() { (cd "$r" && sed -n 's/^       \(git .*\)$/\1/p' "$tmp/out" | sed "s/<that branch>/$1/" > "$tmp/steps" && [ -s "$tmp/steps" ] && bash -e "$tmp/steps") > "$tmp/steps.out" 2>&1; }
team; echo x > "$r/projects/demo/app.ts"; mkdir -p "$r/projects/demo/my dir"
bait=(projects/demo/prod.env projects/demo/service.key "projects/demo/my dir/prod.env.bak" human-required/open/id_rsa)
for f in "${bait[@]}"; do echo dummy > "$r/$f"; done
echo mine > "$r/mine.txt"; echo dummy > "$r/root.pem"; git -C "$r" add mine.txt root.pem projects/demo/service.key
refuses 3 "a team repository with env and key files: they are named, and so is the rest" projects/demo/prod.env projects/demo/service.key 'my\ dir/prod.env.bak' human-required/open/id_rsa root.pem projects/demo/app.ts
if printed main; then ok "the printed steps run as they are"; else bad "the printed steps: $(tail -3 "$tmp/steps.out" | tr '\n' '|')"; fi
got=$(git -C "$r" diff --name-only main setup/demo 2>/dev/null)
check "they commit what kickoff wrote" lines "$got" projects/demo/{CLAUDE.md,.gitignore,.ai-setup/config.json,.ai-setup/classes.tsv} .claude/rules/demo-tests.md .claude/settings.json .ai-slot-include human-required/open/.gitkeep
check "and no env file, no key file, no other work" eval '[ -n "$got" ] && ! grep -qE "env|key|pem|id_rsa|mine|app.ts" <<<"$got"'
echo dummy > "$r/projects/demo/late.env"; git -C "$r" checkout -q -f main; git -C "$r" branch -q -D setup/demo; setup; run; echo dummy > "$r/projects/demo/later.key"; printed main
check "nor one that came after they were printed" eval '[ -n "$(git -C "$r" diff --name-only main setup/demo)" ] && ! git -C "$r" diff --name-only main setup/demo | grep -qE "env|key"'
# Every file ai-bootstrap writes, asked of a repository that holds nothing else, so that a new template is not forgotten.
fresh; git init -q "$r"; "$root/bin/ai-bootstrap" "$r/projects/demo" >/dev/null 2>&1
wrote=(); while IFS= read -r f; do wrote+=("$f"); done < <(git -C "$r" ls-files --others --exclude-standard)
every_written() { local f; for f in "${wrote[@]}"; do "$1" "$f" || return 1; done; }
in_steps() { grep '^       git add -- ' "$tmp/out" | grep -qF -- " $1"; }
not_listed() { ! sed '/new branch/,$d' "$tmp/out" | grep -qF -- "$1"; }
check "bootstrap writes the starter pipeline, and more" eval 'lines "$(printf "%s\n" "${wrote[@]}")" projects/demo/scripts/pipeline.mjs projects/demo/CLAUDE.md'
team; run; printed main
check "in a repository already in use the printed steps name every file bootstrap wrote" every_written in_steps
check "and commit exactly those and the plugin settings" [ "$(git -C "$r" diff --name-only main setup/demo | LC_ALL=C sort)" = "$(printf '%s\n' "${wrote[@]}" .claude/settings.json | LC_ALL=C sort)" ]
new; run
check "a new repository's commit holds every file bootstrap wrote" every_written holds
check "and lists none of them as somebody else's" every_written not_listed
team; printf '.claude/\n' > "$r/.gitignore"; run; printed main; rc=$?
check "with .claude/ git-ignored the printed steps still run" [ $rc = 0 ]

# ---- other things to fix first
new; printf '.claude/*\n!.claude/settings.json\n!.claude/rules/\n' > "$r/.gitignore"; run; rc=$?
check "an ignore file that lets the setup files through is no reason to stop" eval '[ $rc = 0 ] && holds .claude/settings.json && holds .claude/rules/demo-tests.md'
new; git init -q "$r/projects/demo/web"; save "$r/projects/demo/web" a; git -C "$r" add projects/demo/web 2>/dev/null
refuses 4 "a git repository inside the project, staged" "projects/demo/web"
new; printf '#!/bin/sh\nsed "1s/^/X-1 /" "$1" > "$1.n" && mv "$1.n" "$1"\n' > "$r/.git/hooks/commit-msg"; chmod +x "$r/.git/hooks/commit-msg"; run; rc=$?
check "a git hook changes the subject: exit 1, it says so, nothing pushed" eval '[ $rc = 1 ] && grep -q "another subject" "$tmp/out" && [ -z "$(refs "$o")" ]'
team; git -C "$tmp/seed$n" tag v1; git -C "$tmp/seed$n" push -q "$o" v1; git -C "$o" update-ref -d refs/heads/main; rm -rf "$r"; git init -q "$r"; git -C "$r" remote add origin "$o"; setup
refuses 3 "an origin that holds only a tag" "refs/tags/v1"
new; echo '.claude/' > "$r/.gitignore"
refuses 4 "a git-ignored .claude/" ".gitignore:1:.claude/" ".claude/rules/demo-tests.md"
git -C "$r" add -f .claude/rules .claude/settings.json; run; rc=$?
check "and once those files are staged by force they are committed" eval '[ $rc = 0 ] && holds .claude/rules/demo-tests.md'
new; echo x > "$r/projects/demo/gone.txt"; git -C "$r" add projects/demo/gone.txt; rm "$r/projects/demo/gone.txt"; run; rc=$?
check "a staged file that was deleted since is not in the commit" eval '[ $rc = 0 ] && lacks projects/demo/gone.txt && [ -z "$(git -C "$r" status --porcelain)" ]'
new; git init -q "$r/projects/demo/web"; echo x > "$r/projects/demo/web/a"
refuses 4 "a git repository inside the project" "projects/demo/web"

# ---- wrong use
new; before=$(state)
usage() { local label=$1; shift; (cd "$r" && "$root/bin/ai-first-commit" "$@") > "$tmp/out" 2>&1; local rc=$?; if [ $rc = 2 ] && [ "$(state)" = "$before" ]; then ok "$label: exit 2"; else bad "$label: exit $rc"; fi; }
usage "no argument"; usage "two arguments" projects/demo projects/b; usage "an option" --force; usage "a folder that is not there" projects/none
usage "a folder without the setup" projects; usage "the repository root" .
exit $fail
