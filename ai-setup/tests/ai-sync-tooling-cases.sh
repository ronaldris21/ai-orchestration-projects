#!/usr/bin/env bash
# ai-sync-tooling: it sees main's ai-setup/ commits from whatever folder it is started in, the project folder included.
# Throwaway repos with a bare origin. gh, treehouse, claude and the merged tree's run-all.sh are stubs.
set -uo pipefail
bin=${1:-$(cd "$(dirname "$0")/.." && pwd)/bin}
tmp=$(mktemp -d); tmp=$(cd "$tmp" && pwd -P); trap 'rm -rf "${tmp:?}"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
real=$(command -v git); mkdir -p "$tmp/bin"
# git fails the subcommand in FAIL_GIT; gh records its calls.
printf '#!/bin/sh\nfor a in "$@"; do [ "$a" != "$FAIL_GIT" ] || { echo "fatal: injected $a failure" >&2; exit 128; }; done\nexec "%s" "$@"\n' "$real" > "$tmp/bin/git"
printf '#!/bin/sh\necho "$*" >> "%s/gh.log"\necho https://example.invalid/pull/1\n' "$tmp" > "$tmp/bin/gh"
printf '#!/bin/sh\nexit 0\n' > "$tmp/bin/claude"
cat > "$tmp/bin/treehouse" <<EOF
#!/usr/bin/env bash
if [ "\$1" = return ]; then exec "$real" worktree remove --force "\$2"; fi
while [ \$# -gt 0 ]; do case \$1 in --base) base=\$2; shift ;; -b) branch=\$2; shift ;; esac; shift; done
"$real" worktree add -q -b "\$branch" "$tmp/slot" "origin/\$base" >&2 && echo "$tmp/slot"
EOF
chmod +x "$tmp"/bin/*
export PATH="$tmp/bin:$PATH" TREEHOUSE="$tmp/bin/treehouse"

fail=0
ok() { if [ "$1" = 1 ]; then printf 'ok    %s\n' "$2"; else printf 'FAIL  %s: %s\n' "$2" "$(head -4 <<<"$3" | tr '\n' ' ')"; fail=1; fi; }

s=$tmp/repo; git init -q --bare "$tmp/origin.git"; git init -q -b main "$s"; git -C "$s" remote add origin "$tmp/origin.git"
mkdir -p "$s/projects/demo/.ai-setup" "$s/ai-setup/tests"; echo '{}' > "$s/projects/demo/.ai-setup/config.json"
printf '#!/bin/sh\nexit 0\n' > "$s/ai-setup/tests/run-all.sh"; chmod +x "$s/ai-setup/tests/run-all.sh"
git -C "$s" add -A; git -C "$s" commit -qm base; git -C "$s" push -q origin main main:dev
# synced <folder in the repo> [VAR=value...]: runs the sync into dev from that folder; a pushed branch is read, then removed.
synced() { local from=$1; shift; : > "$tmp/gh.log"
  out=$(cd "$s/$from" && env "$@" "$bin/ai-sync-tooling" dev 2>&1); rc=$?
  pushed=$(git -C "$tmp/origin.git" for-each-ref --format='%(refname:short)' 'refs/heads/t/*')
  [ -z "$pushed" ] || git -C "$s" push -q origin --delete $pushed
  git -C "$s" worktree prune; git -C "$s" for-each-ref --format='%(refname:short)' 'refs/heads/t/*' | xargs -n1 git -C "$s" branch -qD 2>/dev/null; }

synced projects/demo
ok "$([ $rc = 0 ] && [[ "$out" == *"in sync"* ]] && [ ! -s "$tmp/gh.log" ] && echo 1)" "nothing to sync: it says so" "rc=$rc $out"
echo new > "$s/ai-setup/t"; git -C "$s" add -A; git -C "$s" commit -qm tooling; git -C "$s" push -q origin main
for from in . projects/demo; do
  synced "$from"
  ok "$([ $rc = 0 ] && [[ "$out" != *"in sync"* ]] && [ -n "$pushed" ] && grep -q 'pr merge' "$tmp/gh.log" && echo 1)" \
    "main is ahead, started in $from: the commits are found and synced" "rc=$rc pushed=$pushed $out"
done
synced projects/demo FAIL_GIT=rev-list
ok "$([ $rc -ne 0 ] && [[ "$out" != *"in sync"* && "$out" == *"injected rev-list failure"* ]] && [ ! -s "$tmp/gh.log" ] && [ -z "$pushed" ] && echo 1)" \
  "the count cannot be read: it fails and shows git's error" "rc=$rc $out"

exit $fail
