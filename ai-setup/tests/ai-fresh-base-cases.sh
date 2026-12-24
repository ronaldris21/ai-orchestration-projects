#!/usr/bin/env bash
# ai-fresh-base: exit 0 fresh, 1 stale and merges clean, 2 stale with conflicts,
# 3 risk high without PLAN APPROVED (checked first, so it wins over 1 and 2).
# Throwaway repo with an origin, tickets under p/.ai-setup, and riskPaths ["db/"].
set -uo pipefail
bin="$(cd "$(dirname "$0")/../bin" && pwd)/ai-fresh-base"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
repo=$tmp/repo tickets=$tmp/p/.ai-setup/tickets
mkdir -p "$tickets"; echo '{"riskPaths":["db/"]}' > "$tmp/p/.ai-setup/config.json"
export AI_SETUP_TICKETS="$tickets"
G() { git -C "$repo" "$@"; }
git init -q --bare "$tmp/origin.git"
git init -q -b dev "$repo"; G config user.email t@t; G config user.name t; G remote add origin "$tmp/origin.git"
echo base > "$repo/README.md"; echo base > "$repo/shared.txt"; G add -A; G commit -qm base; G push -q origin dev
# branch <name> <file>...: commit the files on a new branch from dev.
branch() { local b=$1 f; shift; G switch -q -c "$b" dev
  for f in "$@"; do mkdir -p "$(dirname "$repo/$f")"; echo "$b" > "$repo/$f"; done
  G add -A; G commit -qm "$b"; G switch -q dev; }
# ticket <ID> [frontmatter lines] [log lines]
ticket() { printf -- '---\nid: %s\nstatus: in-progress\n%s---\n\n## Log\n%s' "$1" "${2:-}" "${3:-}" > "$tickets/$1-x.md"; }
APPROVED='- 2026-12-06 10:00 · reviewer · PLAN APPROVED @ 2026-12-06'$'\n'

branch t/T-1-normal src/a.ts;           ticket T-1
branch t/T-2-risky db/schema.sql;       ticket T-2 $'risk: high\n'
branch t/T-3-planned db/schema.sql;     ticket T-3 $'risk: high\n' "$APPROVED"
branch t/T-4-unflagged db/schema.sql;   ticket T-4
branch t/T-5-touches src/b.ts;          ticket T-5 $'touches: [db/]\n'
branch t/T-6-flagonly src/c.ts;         ticket T-6 $'risk: high\n'
branch t/T-7-stale db/schema.sql;       ticket T-7 $'risk: high\n'
branch t/T-8-stale-planned db/schema.sql; ticket T-8 $'risk: high\n' "$APPROVED"
branch t/T-9-stale-normal src/d.ts;     ticket T-9
branch t/T-10-conflict shared.txt;      ticket T-10
branch t/T-11-noticket db/schema.sql
branch t/tooling-thing db/schema.sql
branch t/T-15-prose db/schema.sql; ticket T-15 $'risk: high\n' $'- 2026-12-06 · orchestrator · will close once CLK-1 PLAN APPROVED\n'
branch t/T-16-reopened db/schema.sql; ticket T-16 $'risk: high\n' "$APPROVED"$'- 2026-12-06 11:00 · reviewer · PLAN CHANGES (rev 2)\n'
branch t/T-14-planchanges db/schema.sql; ticket T-14 $'risk: high\n' $'- 2026-12-06 · reviewer · PLAN CHANGES\n'
G push -q origin t/T-1-normal

fail=0
check() { local want=$1 label=$2 br=$3 base=${4:-dev} out rc
  out=$(cd "$repo" && "$bin" "$br" "$base" 2>&1); rc=$?
  if [ "$rc" = "$want" ]; then printf 'ok    exit %s  %s\n' "$rc" "$label"; else printf 'FAIL  exit %s (want %s)  %s\n        %s\n' "$rc" "$want" "$label" "$out"; fail=1; fi
  LAST=$out; }
MSG="risk high without an approved plan; stop and ask the orchestrator for a plan"
says_risk() { if grep -qF "$MSG" <<<"$LAST"; then printf 'ok    message  %s\n' "$1"; else printf 'FAIL  message missing: %s\n        %s\n' "$1" "$LAST"; fail=1; fi; }

check 0 "fresh, normal ticket"                                   t/T-1-normal
check 0 "origin/<branch> argument form"                          origin/t/T-1-normal origin/dev
check 3 "diff in riskPaths, ticket risk: high, no plan"          t/T-2-risky;      says_risk "T-2"
check 0 "same with PLAN APPROVED in the log"                     t/T-3-planned
check 3 "diff in riskPaths, ticket not flagged, no plan"         t/T-4-unflagged;  says_risk "T-4"
check 3 "ticket touches: db/, diff elsewhere, no plan"           t/T-5-touches
check 3 "ticket risk: high only (ai-risk prints normal), no plan" t/T-6-flagonly
check 3 "PLAN CHANGES is not an approval"                        t/T-14-planchanges
check 3 "prose mentioning PLAN APPROVED is not an approval"       t/T-15-prose
check 3 "a later reviewer PLAN CHANGES supersedes an approval"    t/T-16-reopened
check 0 "ticket branch with no ticket file is not risk-checked"  t/T-11-noticket
check 0 "non-ticket branch is not risk-checked"                  t/tooling-thing

echo dev2 > "$repo/dev2.txt"; G add -A; G commit -qm "dev moves"; G push -q origin dev
check 3 "stale and risky without a plan: 3 wins over 1"          t/T-7-stale;      says_risk "T-7 stale"
check 1 "stale and risky with a plan: still 1"                   t/T-8-stale-planned
check 1 "stale, normal: unchanged exit 1"                        t/T-9-stale-normal
echo conflict > "$repo/shared.txt"; G add -A; G commit -qm "dev edits shared"; G push -q origin dev
check 2 "stale with conflicts: unchanged exit 2"                 t/T-10-conflict

# A read that fails is never "fresh": exit 4, it cannot tell.
mkdir -p "$tmp/shim"; realgit=$(command -v git)
printf '#!/bin/sh\nfor a in "$@"; do [ "$a" != "$FAIL_GIT" ] || { echo "fatal: injected $a failure" >&2; exit 128; }; done\nexec %s "$@"\n' "$realgit" > "$tmp/shim/git"; chmod +x "$tmp/shim/git"
FAIL_GIT=diff PATH="$tmp/shim:$PATH" check 4 "git diff fails on a stale head"       t/tooling-thing
FAIL_GIT=merge-base PATH="$tmp/shim:$PATH" check 4 "git merge-base fails"           t/tooling-thing
FAIL_GIT=fetch PATH="$tmp/shim:$PATH" check 4 "fetch fails: the refs may be stale"  t/T-1-normal
if [[ "$LAST" == *"fatal: injected fetch failure"* ]]; then echo "ok    the fetch refusal shows git's error"
else echo "FAIL  the fetch refusal hides git's error: $LAST"; fail=1; fi
cp "$tmp/p/.ai-setup/config.json" "$tmp/config.bak"; echo '{' > "$tmp/p/.ai-setup/config.json"
check 4 "ai-risk cannot answer for a ticket branch"                                 t/T-1-normal
cp "$tmp/config.bak" "$tmp/p/.ai-setup/config.json"
exit $fail
