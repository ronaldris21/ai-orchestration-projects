#!/usr/bin/env bash
# ai-doctor's secret-in-worktree check, the predicate behind it, and what ai-bootstrap writes. Dummy values only.
set -uo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
fail=0
ok() { printf 'ok    %s\n' "$1"; }
bad() { printf 'FAIL  %s\n' "$1"; fail=1; }
# Only the new check is judged: the other preflight tools are stubbed so it stays offline and fast.
mkdir "$tmp/bin"; for b in docker claude gh; do printf '#!/bin/sh\nexit 0\n' > "$tmp/bin/$b"; chmod +x "$tmp/bin/$b"; done
repo=$tmp/repo; git init -q "$repo"; printf '.env*\n' > "$repo/.gitignore"; printf 'X=1\n' > "$repo/.env.dev"
label='.worktreeinclude selects no secret file'
doctor() { (cd "${1:-$repo}" && PATH="$tmp/bin:$PATH" "$root/bin/ai-doctor") > "$tmp/out" 2>&1; }
line() { grep -F "$label" "$tmp/out"; }

doctor; if line | grep -q '^PASS'; then ok "no .worktreeinclude passes"; else bad "no .worktreeinclude ($(line))"; fi
printf '.env.dev\n' > "$repo/.worktreeinclude"
doctor; rc=$?
if [ $rc -ne 0 ] && line | grep -q '^FAIL' && line | grep -q '\.env\.dev' && line | grep -q 'move this line to .ai-slot-include' && ! grep -q 'X=1' "$tmp/out"; then
  ok "a .worktreeinclude that selects a secret fails and names it"; else bad "selected secret (rc=$rc, $(line))"; fi
mkdir "$repo/sub"; doctor "$repo/sub"; if line | grep -q '^FAIL'; then ok "checked from a subdirectory too"; else bad "from a subdirectory ($(line))"; fi
mv "$repo/.worktreeinclude" "$repo/.ai-slot-include"
doctor; if line | grep -q '^PASS'; then ok "the same line in .ai-slot-include passes"; else bad "moved line ($(line))"; fi
printf 'notes.txt\n.env.sample\n' > "$repo/.worktreeinclude"; : > "$repo/notes.txt"; : > "$repo/.env.sample"
doctor; if line | grep -q '^PASS'; then ok "templates and other files pass"; else bad "templates ($(line))"; fi

# The one name rule, as ai-doctor asks it.
named() { printf '%s\0' "$1" | "$root/bin/_ai-guard-words.pl" --secret-names | grep -qxF -- "$1"; }
for n in .env .env.production .env.development.local .env.example.local .envrc foo.env; do
  if named "$n"; then ok "secret name $n"; else bad "secret name $n"; fi; done
for n in .env.example .env.sample .env.template .envrc.md environment.ts; do
  if ! named "$n"; then ok "not a secret name: $n"; else bad "not a secret name: $n"; fi; done
mkdir "$tmp/cut"; cp "$root/bin/ai-doctor" "$tmp/cut/"; : > "$tmp/cut/_ai-guard-words.pl"; chmod +x "$tmp/cut/_ai-guard-words.pl"
printf '.env.dev\n' > "$repo/.worktreeinclude"
(cd "$repo" && PATH="$tmp/bin:$PATH" "$tmp/cut/ai-doctor") > "$tmp/out" 2>&1
if line | grep -q '^FAIL.*cannot check'; then ok "an empty word scan fails the check"; else bad "empty word scan ($(line))"; fi
rm "$repo/.worktreeinclude"

boot() { AI_SETUP_ROOT="$root" "$root/bin/ai-bootstrap" "$1" > "$tmp/boot" 2>&1; }
b=$tmp/boot-repo; git init -q "$b"
boot "$b/proj"; rc=$?
if [ $rc -eq 0 ] && [ "$(cat "$b/.ai-slot-include" 2>/dev/null)" = $'.env\n.env.local' ] && [ -z "$(find "$b" -name .worktreeinclude)" ] && grep -q 'add   .ai-slot-include: .env' "$tmp/boot"; then
  ok "bootstrap writes .ai-slot-include at the repo root and no .worktreeinclude"; else bad "bootstrap manifest (rc=$rc: $(cat "$tmp/boot"))"; fi
before=$(cat "$b/.ai-slot-include" 2>/dev/null); boot "$b/proj"
if [ -n "$before" ] && [ "$(cat "$b/.ai-slot-include")" = "$before" ] && ! grep -q 'add   .ai-slot-include' "$tmp/boot"; then ok "a second bootstrap adds nothing"; else bad "idempotent bootstrap"; fi
b2=$tmp/boot2; git init -q "$b2"; printf 'projects/x/.env.development' > "$b2/.ai-slot-include"
boot "$b2"
if [ "$(cat "$b2/.ai-slot-include")" = $'projects/x/.env.development\n.env\n.env.local' ]; then ok "an existing manifest keeps its lines, even without a final newline"; else bad "existing manifest: $(cat "$b2/.ai-slot-include")"; fi
exit $fail
