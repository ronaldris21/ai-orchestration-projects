#!/usr/bin/env bash
# ai-ticket-check: duplicate IDs and --scenes, plus the ready-ticket gate in ai-dispatch. Temp repos and a fake claude only.
set -euo pipefail
here="$(cd "$(dirname "$0")/../bin" && pwd)"
bin="$here/ai-ticket-check"
template="$here/../templates/ui-scenes.md"
tmp=$(cd "$(mktemp -d)" && pwd -P); trap 'rm -rf "$tmp"' EXIT
fail=0
unset AI_SETUP_TICKETS AI_SETUP_PROJECT AI_SETUP_ROOT GIT_DIR GIT_COMMON_DIR GIT_WORK_TREE BASH_ENV ENV
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
ok() { echo "ok   $1"; }
no() { echo "FAIL $1"; fail=1; }

r="" p="" f="" rc=0 out=""
UI='{"evidence":{"ui":["src/app/","src/components/"],"baselines":"b","interaction":"x"}}'
fresh() { # fresh [project folder]: a repo whose origin/dev config names two UI paths
  r=$(mktemp -d "$tmp/repo.XXXXXX"); git init -q "$r"; p="$r${1:+/$1}"; mkdir -p "$p/.ai-setup/tickets"
  echo "$UI" > "$p/.ai-setup/config.json"
  git -C "$r" add -A; git -C "$r" commit -qm c; git -C "$r" update-ref refs/remotes/origin/dev HEAD
  f="$p/.ai-setup/tickets/T-1-x.md"
}
KEYS="empty typical packed short-beside-long several-short overlap longest-text last-valid-slot in-progress growth past-year no-permission second-submit refused keyboard"
answers() { # every key answered, one n/a with its reason
  local k
  for k in $KEYS; do if [ "$k" = past-year ]; then echo "- $k: n/a: shows today only"; else echo "- $k: test: seeds $k rows"; fi; done
}
ticket() { # ticket <ui line or ""> <touches> [body]
  { printf -- '---\nid: T-1\nstatus: ready\n'; [ -z "$1" ] || echo "$1"; printf 'touches: %s\nassignee:\n---\n\n## Story\ns\n\n' "$2"
    printf '%s\n' "${3:-}"; printf '\n## Log\n- created\n'; } > "$f"
}
scenes() { ticket 'ui: true' src/components/a.tsx "$(printf '## Scenes\n%s' "$1")"; }
run() { rc=0; out=$(bash "$bin" --scenes "$f" 2>&1) || rc=$?; }
says() { local re; for re in "$@"; do grep -Eq -- "$re" <<<"$out" || return 1; done; }
passes() { run; if [ "$rc" = 0 ] && [ -z "$out" ]; then ok "$1"; else no "$1 (rc $rc: $out)"; fi; }
refused() { local n="$1"; shift; run; if [ "$rc" = 1 ] && says "$@"; then ok "$n"; else no "$n (rc $rc: $out)"; fi; }
broken() { local n="$1"; shift; run; if [ "$rc" -gt 1 ] && says "$@"; then ok "$n"; else no "$n (rc $rc: $out)"; fi; }

# duplicate IDs
fresh; ticket '' docs; d="$p/.ai-setup/tickets"
rc=0; out=$(bash "$bin" "$d" 2>&1) || rc=$?
if [ "$rc" = 0 ] && [ -z "$out" ]; then ok "one file per ID is clean"; else no "one file per ID is clean (rc $rc: $out)"; fi
mkdir "$d/archive"; : > "$d/archive/T-1-y.md"
rc=0; out=$(bash "$bin" "$d" 2>&1) || rc=$?
if [ "$rc" = 1 ] && says 'DUPLICATE T-1:'; then ok "two files for one ID are listed"; else no "two files for one ID are listed (rc $rc: $out)"; fi
rc=0; out=$(bash "$bin" --new "$d/T-1-z.md" 2>&1) || rc=$?
if [ "$rc" = 1 ] && says 'T-1 is already used'; then ok "--new refuses a second file for an ID"; else no "--new refuses a second file for an ID (rc $rc: $out)"; fi

# the Scenes section
fresh; scenes "$(answers)"; passes "complete: every key has test: or n/a: with a reason"
scenes "$(answers | grep -v '^- growth:')"; refused "one scene missing is named" 'missing \(add a line\): growth$'
if says 'empty \(|unknown \('; then no "only the missing list is printed"; else ok "only the missing list is printed"; fi
scenes "$(answers | sed 's/^- past-year:.*/- past-year: n\/a:/')"; refused "n/a without a reason is empty" 'empty \(.*: past-year$'
scenes "$(answers | sed 's/^- empty:.*/- empty: test:  /')"; refused "test: with nothing after it is empty" 'empty \(.*: empty$'
scenes "$(answers | sed 's/^- empty:.*/- empty: later/')"; refused "an answer that is neither test: nor n/a: is empty" 'empty \(.*: empty$'
scenes "$(answers; echo '- emtpy: test: x')"; refused "an unknown key is named" 'unknown \(.*: emtpy$'
scenes "$(answers; printf 'Note: prose is free\n  - detail: a sub-bullet too')"; passes "prose and sub-bullets are not keys"
scenes "$(answers | grep -v '^- overlap:'; printf '```\n- overlap: test: in a fence\n```')"
refused "an answer in a code fence does not count" 'missing.*overlap'
scenes "$(answers | grep -v '^- overlap:'; printf '<!--\n- overlap: test: in a comment\n-->')"
refused "an answer in an HTML comment does not count" 'missing.*overlap'
scenes "$(answers | sed 's/^- empty:.*/- empty: <!-- test: hint -->/')"; refused "a comment after the key does not answer it" 'empty \(.*: empty$'
scenes "$(printf '```\n<!--\n```\n'; answers)"; passes "a comment opener inside a fence opens nothing"
scenes "$(printf '<!--\n```\n-->\n'; answers)"; passes "a fence inside a comment opens nothing"
ticket 'ui: true' docs "$(printf '## Scenes\n\n## Notes\n'; answers)"; refused "answers under another heading do not count" 'missing.*keyboard'
ticket 'ui: true' docs ''; refused "no Scenes section" 'needs a "## Scenes" section' 'templates/ui-scenes.md' 'keyboard'
ticket 'ui: true' docs "$(printf '```\n## Scenes\n'; answers; printf '```')"; refused "a Scenes section inside a fence does not count" 'needs a "## Scenes"'
ticket 'ui: true' docs "$(cat "$template" 2>/dev/null)"
refused "the pasted template does not pass unfilled" "empty \\(.*: ${KEYS// /, }\$"
ticket 'ui: true' docs "$(sed -E 's/^(- [a-z-]+:).*/\1 test: seeded/' "$template" 2>/dev/null)"; passes "the filled template passes"
# a placeholder is not an answer: it takes a letter or a digit outside <...>
all() { answers | sed "s/^\(- [a-z-]*:\).*/\1 $1/"; }
for v in 'test: <data or test name>' 'n\/a: <reason>' 'n\/a: .' 'test: -' 'test: <a>, <b>.'; do
  scenes "$(all "$v")"; refused "a placeholder is empty: ${v//\\/}" "empty \\(.*: ${KEYS// /, }\$"
done
scenes "$(all 'test: <Row> with 3 rows')"; passes "text beside <...> is an answer"

# CRLF
crlf() { sed 's/$/\r/' "$f" > "$f.c" && mv "$f.c" "$f"; }
scenes "$(answers)"; crlf; passes "CRLF: a complete ticket passes"
scenes "$(answers | grep -v '^- keyboard:')"; crlf; refused "CRLF: a missing scene is named" 'missing.*keyboard'
ticket '' src/components/a.tsx; crlf; refused "CRLF: ui: missing with a UI path" 'no ui: line'

# the ui: line
ticket '' src/components/team; refused "ui: missing with a UI path says what to add" 'src/components/team' 'Add "ui: true"' 'ui: false  #'
ticket '' 'docs/a.md, src/server/x.ts'; passes "ui: missing without a UI path"
ticket '' ''; passes "ui: missing and no touches"
ticket '' 'src/app/(app) (new)'; refused "a bracketed folder with a note is a UI path" 'no ui: line'
for item in src ./src/app 'src/*' 'src/{app,server}' src/app; do
  ticket '' "$item"; refused "a folder or pattern holding a UI path counts: $item" 'no ui: line'
done
ticket '' src/components/a.test.tsx; passes "a test file under a UI path changes nothing on screen"
ticket 'ui: false' docs; passes "ui: false without a UI path needs no reason"
ticket 'ui: false' src/components; refused "ui: false with a UI path and no reason" 'Give the reason on the same line'
ticket 'ui: false  #' src/components; refused "punctuation is not a reason" 'Give the reason'
ticket 'ui: false  # <why nothing on screen changes>' src/components; refused "ui: false with the placeholder is no reason" 'Give the reason'
ticket 'ui: false  # renames a helper only' src/components; passes "ui: false with a reason"
ticket 'ui: yes' docs; refused "ui: must be true or false" 'ui: must be true or false'
printf -- '---\ntouches: docs\n---\nui: true\n' > "$f"; passes "ui: outside the frontmatter is prose"

# a project in a folder of its own, and where the UI paths come from
fresh apps/web
for item in apps/web/src/components/x apps/web apps src/app/page.tsx; do
  ticket '' "$item"; refused "project folder: $item holds a UI path" 'no ui: line'
done
ticket '' apps/api/src/app/x; passes "another project's folder is not this one's UI"
fresh; echo '{}' > "$p/.ai-setup/config.json"; ticket '' src/components; refused "origin/dev's config is read before the checkout's" 'no ui: line'
git -C "$r" update-ref -d refs/remotes/origin/dev; passes "no evidence config anywhere: no UI paths"
echo "$UI" > "$p/.ai-setup/config.json"; refused "without origin/dev the checkout's config is read" 'no ui: line'

# a check that cannot answer
echo nope > "$p/.ai-setup/config.json"; broken "an unreadable config is a failure, not a pass" 'cannot read'
echo '{"evidence":{"ui":"src/"}}' > "$p/.ai-setup/config.json"; broken "evidence.ui that is not a list is a failure" 'evidence.ui'
echo 'no frontmatter' > "$f"; broken "a file without frontmatter is a failure" 'frontmatter'
rm "$f"; broken "a missing file is a failure" 'cannot read'
f="$tmp/loose.md"; printf -- '---\ntouches: src\n---\n' > "$f"; broken "outside a project the UI paths are unknown" 'not inside an ai-setup project'

# ai-dispatch builder: only a ready ticket is checked
mkdir "$tmp/fake"; printf '#!/bin/sh\necho ran >> "%s"\n' "$tmp/fake/calls" > "$tmp/fake/claude"; chmod +x "$tmp/fake/claude"
dispatch() { # dispatch <ID>: rc, out, and ran=1 when claude was started
  rm -f "$tmp/fake/calls"; rc=0; out=$(cd "$r" && PATH="$tmp/fake:$PATH" bash "$here/ai-dispatch" builder "$1" 2>&1) || rc=$?
  ran=0; [ ! -e "$tmp/fake/calls" ] || ran=1
}
held() { local n="$1"; shift; if [ "$rc" != 0 ] && [ "$ran" = 0 ] && says "$@"; then ok "$n"; else no "$n (rc $rc ran $ran: $out)"; fi; }
sent() { if [ "$rc" = 0 ] && [ "$ran" = 1 ]; then ok "$1"; else no "$1 (rc $rc ran $ran: $out)"; fi; }
status() { sed -i.bak "s/^status: .*/status: $1/" "$f"; rm -f "$f.bak"; }
gate() { echo "$UI" | jq -c --argjson v "$1" '.uiScenes = $v' > "$p/.ai-setup/config.json"; }
fresh; scenes "$(answers | grep -v '^- empty:')"; dispatch T-1; sent "dispatch: no uiScenes key, nothing is checked"
gate false; dispatch T-1; sent "dispatch: uiScenes false"
gate '"yes"'; dispatch T-1; held "dispatch: an invalid uiScenes refuses" 'must be true or false'
gate true; dispatch T-1; held "dispatch: a ready ticket with a scene missing" 'missing.*empty' 'not dispatched'
crlf; dispatch T-1; held "dispatch: a CRLF ready ticket is checked too" 'not dispatched'
for s in in-progress changes-requested blocked; do scenes ''; status "$s"; dispatch T-1; sent "dispatch: a $s ticket is not stopped"; done
scenes "$(answers)"; dispatch T-1; sent "dispatch: a complete ready ticket"
scenes ''; status in-progress; dispatch T-1b; sent "dispatch: a second branch of a ticket in progress is not stopped"
status ready; dispatch T-1b; held "dispatch: a second branch of a ready ticket is checked" 'T-1-x.md' 'not dispatched'
printf -- '---\nstatus: blocked\n---\n' > "$p/.ai-setup/tickets/T-1b-y.md"; dispatch T-1b; sent "dispatch: a lettered ID with its own file answers for itself"
rm "$p/.ai-setup/tickets/T-1b-y.md"
dispatch T-2; held "dispatch: a ticket that does not exist" 'T-2.*cannot read'
echo 'no frontmatter' > "$f"; printf 'status: ready\n' >> "$f"; dispatch T-1; held "dispatch: a failure of the check refuses" 'frontmatter'

exit $fail
