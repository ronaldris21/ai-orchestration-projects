#!/usr/bin/env bash
# ai-session-start warns when the installed ai-setup plugin is older than the checkout's ai-setup (its gates lack the repo's fixes).
# Expected: "warn" cases print a WARNING naming both versions, "quiet" cases print none.
s=${1:-$(cd "$(dirname "$0")/.." && pwd)/bin/ai-session-start}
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
exit $fail
