#!/usr/bin/env bash
# ai-assign: assigns from ready with zero, and refuses at maxBuilders.
set -euo pipefail
bin="$(cd "$(dirname "$0")/../bin" && pwd)/ai-assign"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/.ai-setup/tickets"; echo '{"maxBuilders":1}' > "$tmp/.ai-setup/config.json"
t() { printf -- '---\nstatus: %s\nassignee:\n---\n' "$2" > "$tmp/.ai-setup/tickets/$1-x.md"; }
t T-1 ready; t T-2 ready; fail=0
printf -- '---\nstatus: ready\nrisk: high\nassignee:\n---\n' > "$tmp/.ai-setup/tickets/T-3-x.md"
if AI_SETUP_TICKETS="$tmp/.ai-setup/tickets" "$bin" T-3 b3 2>/dev/null; then echo "FAIL refuses risk high without an approved plan"; fail=1; else echo "ok   refuses risk high without an approved plan"; fi
printf -- '- 2026-12-06 · reviewer · PLAN APPROVED\n' >> "$tmp/.ai-setup/tickets/T-3-x.md"
AI_SETUP_TICKETS="$tmp/.ai-setup/tickets" "$bin" T-3 b3 >/dev/null && echo "ok   assigns risk high with an approved plan" || { echo "FAIL assigns risk high with an approved plan"; fail=1; }
sed -i.bak 's/^status: in-progress/status: ready/' "$tmp/.ai-setup/tickets/T-3-x.md"; rm -f "$tmp/.ai-setup/tickets/T-3-x.md.bak"
AI_SETUP_TICKETS="$tmp/.ai-setup/tickets" "$bin" T-1 b1 >/dev/null && echo "ok   assigns with zero in-progress" || { echo "FAIL assigns with zero in-progress"; fail=1; }
if AI_SETUP_TICKETS="$tmp/.ai-setup/tickets" "$bin" T-2 b2 2>/dev/null; then echo "FAIL refuses at maxBuilders"; fail=1; else echo "ok   refuses at maxBuilders"; fi
exit $fail
