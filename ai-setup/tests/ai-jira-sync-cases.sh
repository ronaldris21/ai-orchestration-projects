#!/usr/bin/env bash
# Expected: every case prints ok; exits 1 on any FAIL.
# Part 1: ai-jira-sync against a fake jira CLI (AI_JIRA_BIN). Part 2: the real bin/jira against a fake curl,
# for pagination and the status line, then ai-jira-sync on top of both. No network and no credentials.
set -uo pipefail
bin="$(cd "$(dirname "$0")/../bin" && pwd)"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
fail=0
ok() { printf 'ok    %s\n' "$1"; }
bad() { printf 'FAIL  %s\n' "$1"; fail=1; }
check() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (want '$2', got '$3')"; fi; }

proj=$tmp/p; tickets=$proj/.ai-setup/tickets; mkdir -p "$tickets"
echo '{"jiraProjectKey":"CLOCK"}' > "$proj/.ai-setup/config.json"
ticket() { printf -- '---\nid: %s\njira: %s\nstatus: %s\n---\n' "$1" "$2" "$3" > "$tickets/$1-x.md"; }

# ---- Part 1: fake jira CLI -------------------------------------------------------------------------
fake=$tmp/fake; mkdir -p "$fake"
cat > "$fake/jira" <<'EOF'
#!/usr/bin/env bash
d=$(dirname "$0"); echo "$*" >> "$d/calls"
case $1 in
  list) [ -e "$d/list.fail" ] && exit 3; cat "$d/list.tsv" ;;
  get) awk -F'\t' -v k="$2" '$1==k{found=1; print k " [Task] " $2 "  summary"; if ($2!="-") print "status: " $2; print "labels: "} END{exit !found}' "$d/get.tsv" ;;
  move) echo "$2 $3" >> "$d/moves"; echo "$2 → $3" ;;
esac
EOF
chmod +x "$fake/jira"
run() { rm -f "$fake/calls" "$fake/moves"; AI_JIRA_BIN="$fake/jira" "$bin/ai-jira-sync" "$@" "$tickets" 2>"$tmp/err"; }
moves() { [ -f "$fake/moves" ] && sort "$fake/moves" | tr '\n' ';' | sed 's/;$//'; }

# 120 issues in the list: CLOCK-1..120 all "In Progress", the shape a 100-result cap would cut at 100.
for i in $(seq 1 120); do printf 'CLOCK-%s\tIn Progress\tTask\ts\t[]\n' "$i"; done > "$fake/list.tsv"
printf 'CLOCK-300\tDone\n' > "$fake/get.tsv"; printf 'CLOCK-301\t-\n' >> "$fake/get.tsv"
ticket A CLOCK-1 in-progress        # equal: no move
ticket B CLOCK-2 in-review          # differs: one move
ticket C CLOCK-110 changes-requested # beyond the 100th list row, equal: no move
ticket D CLOCK-119 testing          # beyond the 100th list row, differs: one move
ticket E CLOCK-300 done             # not in the list, get says Done: no move
ticket F CLOCK-301 in-review        # not in the list, get prints no status line: no move
ticket G CLOCK-302 in-review        # not in the list, get fails: no move
ticket H "" ready                   # no Jira key: ignored
ticket I CLOCK-3 rejected           # status with no Jira mapping: ignored
out=$(run)
check "moves only the issues whose status differs" "CLOCK-119 Testing;CLOCK-2 In Review" "$(moves)"
check "each move is reported once" 2 "$(grep -c -- '->' <<<"$out")"
grep -q 'CLOCK-2 In Progress -> In Review' <<<"$out" && ok "report names old and new status" || bad "report line: $out"
check "only issues missing from the list are fetched" 3 "$(grep -c '^get ' "$fake/calls")"
grep -q 'CLOCK-301 status unreadable' "$tmp/err" && ok "missing status line: logged, no blind move" || bad "no unreadable note for CLOCK-301"
grep -q 'CLOCK-302 status unreadable' "$tmp/err" && ok "failing get: logged, no blind move" || bad "no unreadable note for CLOCK-302"

out=$(run --dry-run)
check "dry run sends no move" "" "$(moves)"
check "dry run still reports the two differences" 2 "$(grep -c -- '->' <<<"$out")"

printf 'CLOCK-2\tin review\tTask\ts\t[]\n' > "$fake/list.tsv"; ticket B CLOCK-2 in-review
rm -f "$tickets"/[A-I]-x.md; ticket B CLOCK-2 in-review
run >/dev/null; check "status match ignores case" "" "$(moves)"

touch "$fake/list.fail"; run >/dev/null; rc=$?
check "jira list failure: exit 3" 3 $rc
check "jira list failure: no move at all" "" "$(moves)"
rm -f "$fake/list.fail"

# ---- Part 2: the real bin/jira against a fake curl -------------------------------------------------
cb=$tmp/curlbin; mkdir -p "$cb"
cat > "$cb/curl" <<'EOF'
#!/usr/bin/env bash
d=$(dirname "$0"); url="" body="" method=GET
while [ $# -gt 0 ]; do case $1 in -X) method=$2; shift ;; -d) body=$2; shift ;; -u|-H) shift ;; -*) ;; *) url=$1 ;; esac; shift; done
echo "$method ${url#*://*/}" >> "$d/curl.log"
issue() { jq -n --arg k "CLOCK-$1" --arg s "$2" '{key:$k,fields:{summary:"s",status:{name:$s},issuetype:{name:"Task"},labels:[]}}'; }
page() { jq -n --argjson from "$1" --argjson to "$2" --arg tok "$3" --arg st "$4" \
  '{issues:[range($from;$to+1) as $i | {key:("CLOCK-\($i)"),fields:{summary:"s",status:{name:$st},issuetype:{name:"Task"},labels:[]}}]} + (if $tok == "" then {isLast:true} else {nextPageToken:$tok,isLast:false} end)'; }
case "$method ${url#*://*/}" in
  "POST rest/api/3/search/jql")
    echo "$body" >> "$d/bodies"
    case $(jq -r '.nextPageToken // ""' <<<"$body") in
      "") page 1 100 p2 "In Progress" ;;
      p2) page 101 200 p3 "In Progress" ;;
      p3) page 201 230 "" "Done" | jq '.issues += [{key:"CLOCK-231",fields:{summary:"s",issuetype:{name:"Task"},labels:[]}}]' ;;
      *) echo '{"errorMessages":["bad token"]}'; exit 22 ;;
    esac ;;
  "GET rest/api/3/issue/CLOCK-7"*) issue 7 "In Review" ;;
  "GET rest/api/3/issue/CLOCK-231"*) echo '{"key":"CLOCK-231","fields":{"summary":"s","issuetype":{"name":"Task"},"labels":[]}}' ;;
  "POST rest/api/3/issue/"*"/transitions") echo '{}' ;;
  "GET rest/api/3/issue/"*"/transitions") echo '{"transitions":[{"id":"21","name":"In Progress","to":{"name":"In Progress"}},{"id":"31","name":"In Review","to":{"name":"In Review"}}]}' ;;
  *) echo '{}' ; exit 22 ;;
esac
EOF
chmod +x "$cb/curl"
printf 'JIRA_BASE_URL=http://jira.test\nJIRA_EMAIL=agent@example.test\nJIRA_API_TOKEN=fake-test-token\nJIRA_PROJECT=CLOCK\n' > "$tmp/jira-test.env"
J() { PATH="$cb:$PATH" JIRA_ENV_FILE="$tmp/jira-test.env" "$bin/jira" "$@"; }

J list > "$tmp/list.out"; rc=$?
check "jira list: exit 0" 0 $rc
check "jira list: all 231 issues across three pages" 231 "$(wc -l < "$tmp/list.out" | tr -d ' ')"
check "jira list: last page is read to the end" "CLOCK-230	Done" "$(grep "^CLOCK-230" "$tmp/list.out" | cut -f1,2)"
check "jira list: an issue with no status field gets an empty status, not null" "CLOCK-231	" "$(grep "^CLOCK-231" "$tmp/list.out" | cut -f1,2)"
check "jira list: three search calls" 3 "$(grep -c 'POST rest/api/3/search/jql' "$cb/curl.log")"
check "jira list: first call has no token, later calls send the returned one" ",p2,p3" "$(jq -r '.nextPageToken // ""' "$cb/bodies" | tr '\n' ',' | sed 's/,$//')"
check "jira list: JQL is sent on every page" 3 "$(jq -r '.jql' "$cb/bodies" | grep -c .)"
check "jira get: prints a status line" "status: In Review" "$(J get CLOCK-7 | grep '^status:')"
check "jira get: no status field gives an empty status line, not null" "status: " "$(J get CLOCK-231 | grep '^status:')"

# ai-jira-sync on the real bin/jira: statuses of issues on pages 2 and 3 come from the list, with no per-issue get.
rm -f "$tickets"/*.md "$cb/curl.log"
ticket P CLOCK-150 in-progress   # page 2, equal
ticket Q CLOCK-220 done          # page 3, equal
ticket R CLOCK-5 in-review       # page 1, differs
ticket S CLOCK-231 in-review     # a 200 with no status field: unreadable, never the string null
out=$(PATH="$cb:$PATH" JIRA_ENV_FILE="$tmp/jira-test.env" "$bin/ai-jira-sync" "$tickets" 2>"$tmp/err")
check "sync via bin/jira: one move, on the issue that differs" "CLOCK-5 In Progress -> In Review (R-x)" "$out"
check "sync via bin/jira: only the status-less issue is fetched one by one" 1 "$(grep -c 'GET rest/api/3/issue/CLOCK-[0-9]*?' "$cb/curl.log")"
grep -q 'CLOCK-231 status unreadable' "$tmp/err" && ok "sync via bin/jira: status-less issue is not moved" || bad "CLOCK-231 was not reported unreadable"
check "sync via bin/jira: exactly one transition sent" 1 "$(grep -c 'POST rest/api/3/issue/.*/transitions' "$cb/curl.log")"
grep -q 'fake-test-token' "$tmp/err" "$tmp/list.out" 2>/dev/null && bad "token leaked into output" || ok "token never printed"

exit $fail
