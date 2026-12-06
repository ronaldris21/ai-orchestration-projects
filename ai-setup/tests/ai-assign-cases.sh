#!/usr/bin/env bash
# ai-assign: assigns from ready with zero, and refuses at maxBuilders.
set -euo pipefail
bin="$(cd "$(dirname "$0")/../bin" && pwd)/ai-assign"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/.ai-setup/tickets"; echo '{"maxBuilders":1}' > "$tmp/.ai-setup/config.json"
t() { printf -- '---\nstatus: %s\nassignee:\n---\n' "$2" > "$tmp/.ai-setup/tickets/$1-x.md"; }
t T-1 ready; t T-2 ready; fail=0
AI_SETUP_TICKETS="$tmp/.ai-setup/tickets" "$bin" T-1 b1 >/dev/null && echo "ok   assigns with zero in-progress" || { echo "FAIL assigns with zero in-progress"; fail=1; }
if AI_SETUP_TICKETS="$tmp/.ai-setup/tickets" "$bin" T-2 b2 2>/dev/null; then echo "FAIL refuses at maxBuilders"; fail=1; else echo "ok   refuses at maxBuilders"; fi
exit $fail
