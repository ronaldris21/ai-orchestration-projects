#!/usr/bin/env bash
# ai-session-start: one sprint mode line while a sprint state file exists, none without. Temp repo only.
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
s="$here/../bin/ai-session-start"
tmp=$(cd "$(mktemp -d)" && pwd -P); trap 'rm -rf "$tmp"' EXIT
unset AI_SETUP_PROJECT GIT_DIR GIT_COMMON_DIR GIT_WORK_TREE CLAUDE_ENV_FILE CLAUDE_PLUGIN_ROOT
fail=0
ok() { echo "ok   $1"; }
no() { echo "FAIL $1: $2"; fail=1; }

# Fake host numbers for ai-sprint: node gets the stub from a wrapper first in PATH.
mkdir "$tmp/node"
printf '#!/bin/sh\nexec "%s" --require "%s" "$@"\n' "$(command -v node)" "$here/sprint-host-stub.cjs" > "$tmp/node/node"
chmod +x "$tmp/node/node"
export PATH="$tmp/node:$PATH"

r=$tmp/repo; git init -q "$r"; mkdir -p "$r/.ai-setup/.state" "$r/sub"
echo '{}' > "$r/.ai-setup/config.json"
run() { out=$(printf '{"cwd":"%s"}' "$1" | "$s" 2>&1); lines=$(grep -c '^sprint mode' <<<"$out"); }

run "$r"
if [ "$lines" = 0 ] && grep -q '^Branch:' <<<"$out"; then ok "no state file: no sprint line"; else no "no state file: no sprint line" "$out"; fi

sha=$(git -C "$r" -c user.name=t -c user.email=t@example.test commit-tree "$(git -C "$r" mktree </dev/null)" -m dev)
git -C "$r" update-ref refs/remotes/origin/dev "$sha"
printf '{"builders":8,"normal":3,"armedAt":"2026-01-01T00:00:00Z","until":"2999-01-01T00:00:00Z","devSha":"%s","redSince":null,"endedAt":null,"tripped":null}\n' \
  "$sha" > "$r/.ai-setup/.state/sprint.json"
for d in "$r" "$r/sub"; do
  run "$d"
  if [ "$lines" = 1 ] && grep -q '^sprint mode on: cap 8 (sprint 8, normal 3)' <<<"$out"; then ok "armed: one line with both caps, from ${d#"$tmp"/}"
  else no "armed: one line with both caps, from ${d#"$tmp"/}" "$out"; fi
done

echo nope > "$r/.ai-setup/.state/sprint.json"; run "$r"
if [ "$lines" = 1 ] && grep -q 'cannot read' <<<"$out"; then ok "unreadable state: one line that says so"; else no "unreadable state: one line that says so" "$out"; fi

rm "$r/.ai-setup/.state/sprint.json"; mkdir "$r/.ai-setup/.state/sprint.json"; run "$r"
if [ "$lines" = 1 ] && grep -q 'cannot read' <<<"$out"; then ok "a directory in place of the state file: the line says so"; else no "a directory in place of the state file: the line says so" "$out"; fi

printf '#!/bin/sh\nexit 1\n' > "$tmp/node/node"; run "$r"
if [ "$lines" = 1 ] && grep -q 'status failed' <<<"$out"; then ok "ai-sprint failing: the line still appears"; else no "ai-sprint failing: the line still appears" "$out"; fi
exit $fail
