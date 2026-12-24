#!/usr/bin/env bash
# ai-session-start warns when the installed ai-setup plugin is older than the checkout's ai-setup (its gates lack the repo's fixes).
# It also adds one sprint mode line while a sprint state file exists, and none without. Temp repos only.
# Expected: "warn" cases print a WARNING naming both versions, "quiet" cases print none.
here="$(cd "$(dirname "$0")" && pwd)"
s=${1:-$here/../bin/ai-session-start}
# A variable from the caller's session must never reach a real env file or project.
unset AI_SETUP_PROJECT GIT_DIR GIT_COMMON_DIR GIT_WORK_TREE CLAUDE_ENV_FILE CLAUDE_PLUGIN_ROOT
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
fail=0
plugin() { mkdir -p "$1/.claude-plugin"; printf '{"name":"ai-setup","version":"%s"}\n' "$2" > "$1/.claude-plugin/plugin.json"; }
repo() { # repo <dir> <ai-setup version|-> <project names...>
  local d=$1 v=$2 p; shift 2
  git init -q -b dev "$d"
  [ "$v" = - ] || plugin "$d/ai-setup" "$v"
  for p in "$@"; do mkdir -p "$d/projects/$p/.ai-setup"; echo '{}' > "$d/projects/$p/.ai-setup/config.json"; done
  git -C "$d" add -A >/dev/null 2>&1
}
run() { jq -n --arg d "$1" '{cwd:$d}' | CLAUDE_PLUGIN_ROOT="$2" "$s" 2>&1; }
check() { local want=$1 label=$2 out=$3 got=quiet
  [[ "$out" == *WARNING* ]] && got=warn
  if [ "$got" = "$want" ]; then printf 'ok    %-5s %s\n' "$got" "$label"; else printf 'FAIL  %-5s %s (want %s)\n' "$got" "$label" "$want"; fail=1; fi; }

plugin "$tmp/installed-old" 0.5.18; plugin "$tmp/installed-same" 0.5.23; plugin "$tmp/installed-new" 0.6.0; plugin "$tmp/installed-0.5.9" 0.5.9; plugin "$tmp/installed-0.5.10" 0.5.10
repo "$tmp/one" 0.5.23 hourglass
repo "$tmp/many" 0.5.23 hourglass clockify
repo "$tmp/plain" -
mkdir -p "$tmp/plain/sub"; git init -q -b dev "$tmp/noai"

out=$(run "$tmp/one/projects/hourglass" "$tmp/installed-old")
check warn  "installed 0.5.18, checkout 0.5.23 (project session)"          "$out"
[[ "$out" == *0.5.18* && "$out" == *0.5.23* ]] && echo "ok    warning names both versions" || { echo "FAIL  warning does not name both versions: $out"; fail=1; }
check warn  "same in a repo root with several projects"                    "$(run "$tmp/many" "$tmp/installed-old")"
check quiet "installed equals the checkout's"                              "$(run "$tmp/one/projects/hourglass" "$tmp/installed-same")"
check quiet "installed newer than the checkout's"                          "$(run "$tmp/one/projects/hourglass" "$tmp/installed-new")"
check quiet "the plugin root is the checkout's own ai-setup"               "$(run "$tmp/one/projects/hourglass" "$tmp/one/ai-setup")"
check quiet "repo without an ai-setup folder"                              "$(run "$tmp/plain" "$tmp/installed-old")"
check quiet "repo without any project"                                     "$(run "$tmp/noai" "$tmp/installed-old")"
plugin "$tmp/one/ai-setup" 0.5.10
check warn  "versions compare numerically (0.5.9 older than 0.5.10)"       "$(run "$tmp/one/projects/hourglass" "$tmp/installed-0.5.9")"
plugin "$tmp/one/ai-setup" 0.5.9
check quiet "versions compare numerically (0.5.10 is not older than 0.5.9)" "$(run "$tmp/one/projects/hourglass" "$tmp/installed-0.5.10")"

# Sprint mode line. Fake host numbers for ai-sprint: node gets the stub from a wrapper first in PATH.
ok() { echo "ok    $1"; }
no() { echo "FAIL  $1: $2"; fail=1; }
mkdir "$tmp/node"
printf '#!/bin/sh\nexec "%s" --require "%s" "$@"\n' "$(command -v node)" "$here/sprint-host-stub.cjs" > "$tmp/node/node"
chmod +x "$tmp/node/node"
export PATH="$tmp/node:$PATH"

r=$tmp/sprint; git init -q "$r"; mkdir -p "$r/.ai-setup/.state" "$r/sub"
echo '{}' > "$r/.ai-setup/config.json"
sprint_run() { out=$(printf '{"cwd":"%s"}' "$1" | "$s" 2>&1); lines=$(grep -c '^sprint mode' <<<"$out"); }

sprint_run "$r"
if [ "$lines" = 0 ] && grep -q '^Branch:' <<<"$out"; then ok "no state file: no sprint line"; else no "no state file: no sprint line" "$out"; fi

sha=$(git -C "$r" -c user.name=t -c user.email=t@example.test commit-tree "$(git -C "$r" mktree </dev/null)" -m dev)
git -C "$r" update-ref refs/remotes/origin/dev "$sha"
printf '{"builders":8,"normal":3,"armedAt":"2026-01-01T00:00:00Z","until":"2999-01-01T00:00:00Z","devSha":"%s","redSince":null,"endedAt":null,"tripped":null}\n' \
  "$sha" > "$r/.ai-setup/.state/sprint.json"
for d in "$r" "$r/sub"; do
  sprint_run "$d"
  if [ "$lines" = 1 ] && grep -q '^sprint mode on: cap 8 (sprint 8, normal 3)' <<<"$out"; then ok "armed: one line with both caps, from ${d##*/}"
  else no "armed: one line with both caps, from ${d##*/}" "$out"; fi
done

echo nope > "$r/.ai-setup/.state/sprint.json"; sprint_run "$r"
if [ "$lines" = 1 ] && grep -q 'cannot read' <<<"$out"; then ok "unreadable state: one line that says so"; else no "unreadable state: one line that says so" "$out"; fi

rm "$r/.ai-setup/.state/sprint.json"; mkdir "$r/.ai-setup/.state/sprint.json"; sprint_run "$r"
if [ "$lines" = 1 ] && grep -q 'cannot read' <<<"$out"; then ok "a directory in place of the state file: the line says so"; else no "a directory in place of the state file: the line says so" "$out"; fi

printf '#!/bin/sh\nexit 1\n' > "$tmp/node/node"; sprint_run "$r"
if [ "$lines" = 1 ] && grep -q 'status failed' <<<"$out"; then ok "ai-sprint failing: the line still appears"; else no "ai-sprint failing: the line still appears" "$out"; fi
exit $fail
