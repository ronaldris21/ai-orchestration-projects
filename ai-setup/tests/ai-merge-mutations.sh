#!/usr/bin/env bash
# Removes ai-merge's checks one at a time and runs ai-merge-cases.sh on each copy: every removal must turn a case red.
# Prints one table row per check: | removed check | first case that goes red |. Slow (up to one suite run per check), so it
# is not part of the normal test run: run it after you change ai-merge or its cases.
#   ai-merge-mutations.sh [jobs, default 4] [only checks whose name matches this regex]
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd); jobs=${1:-4} only=${2:-.}
work=$(cd "$(mktemp -d)" && pwd -P); trap 'rm -rf "${work:?}"' EXIT
cp "$here/ai-merge-cases.sh" "$work/cases.sh"; cp "$here/_par.sh" "$work/"; n=0
# cut <check> <perl substitution on the whole file> [file]
cut_check() {
  [[ "$1" =~ $only ]] || return 0
  n=$((n + 1)); local d; d=$work/$(printf %03d $n); mkdir "$d"; cp -R "$here/../bin" "$d/bin"; echo "$1" > "$d/name"
  local f=$d/bin/${3:-ai-merge} before; before=$(cksum < "$f")
  perl -0pi -e "$2" "$f"
  if [ "$(cksum < "$f")" = "$before" ]; then echo "the removal does not match the code any more" > "$d/broken"
  elif ! bash -n "$f" 2>/dev/null; then echo "the removal breaks the syntax" > "$d/broken"; fi
}
cut_check "started through bash is refused" 's/^\[\[ \$- == .*\n//m'
cut_check "bash -p ignores BASH_ENV" 's/^#!\/bin\/bash -p/#!\/bin\/bash/; s/^\[\[ \$- == .*\n//m'
cut_check "inherited variables are dropped" 's/^for v in .*\n//m'
cut_check "PATH is fixed" 's/compgen -e\)/compgen -e | grep -vx PATH)/; s/^export PATH=.*\n//m'
cut_check "HOME is fixed" 's/compgen -e\)/compgen -e | grep -vx HOME)/; s/^export HOME=.*\n//m'
cut_check "children get a fixed environment" 's/env -i HOME="\$HOME" PATH="\$PATH"/env/'
cut_check "children do not hold the lock" 's/8>&- 9>&-; \}/8>&-; }/'
cut_check "PR number format" 's/"\$pr" =~ \S+ && //'
cut_check "approved SHA has 40 characters" 's/\{40\}\$ \]\] \|\| refuse "ai-merge/+\$ ]] || refuse "ai-merge/'
cut_check "one merge at a time" 's/^if \[ -x \/usr\/bin\/lockf.*/true/m'
cut_check "gh answer must be readable" 's/^  \[\[ "\$head" =~ .*\n//m; s/ \|\| return 1\n  IFS/\n  IFS/; s/^read_pr \|\| refuse.*$/read_pr/m'
cut_check "gh answer must be complete" 's/^  \[\[ "\$head" =~ .*\n//m'
cut_check "closed PR" 's/MERGED\) merged=1 ;; \*\) refuse.*$/MERGED) merged=1 ;; esac/m'
cut_check "base is dev or main" 's/^\[\[ "\$base" =~ .*\n//m'
cut_check "ticket branch" 's/ \|\| refuse "\$branch is not a ticket branch"/ || [[ T-1 =~ (.*) ]]/'
cut_check "one ticket file" 's/^  \[ -z "\$ticket" \] \|\| refuse.*\n//m'
cut_check "ticket exists" 's/^\[ -n "\$ticket" \] \|\| refuse.*\n//m'
cut_check "CI record" 's/^check_ci\n//m'
cut_check "fetch" 's/(git fetch -q origin "\+refs\/heads\/\$branch.*") \|\| refuse.*/$1/'
cut_check "PR head is the remote branch tip" 's/^  \[ "\$\(git rev-parse "origin\/\$branch"\)".*\n//m'
cut_check "ai-fresh-base" 's/^  out=\$\(clean "\$here\/ai-fresh-base".*\n//m'
cut_check "head contains the base tip" 's/^  git merge-base --is-ancestor "origin\/\$base" "\$want".*\n//m'
cut_check "ai-risk" 's/^  out=\$\(clean "\$here\/ai-risk".*\n//m'
cut_check "ticket status before the merge" 's/^  \[\[ "\$old_status" =~ \^\(in-review\|verified\)\$ \]\].*\n//m'
cut_check "ticket and approval" 's/^  check_ticket\n//mg'
cut_check "ticket and approval before the PR leaves draft" 's/^  check_ticket\n  step="merge gate"/  step="merge gate"/m'
cut_check "ticket and approval right before the merge" 's/  check_ticket\n  step="same PR"\n/  step="same PR"\n/'
cut_check "verdict must parse" 's/(out=\$\(ai_review_verdict "\$state\/merge.verdicts"\)) \|\| refuse "\$out[^"]*"/$1; out=\$(grep -oE "[0-9a-f]{40}" <<<"\$out" | tail -1); [ -n "\$out" ] || out=\$approved/'
cut_check "verdict names the approved SHA" 's/^  \[ "\$out" = "\$approved" \].*\n//m'
cut_check "patch unchanged since the approval" 's/^  \[ "\$approved" = "\$head" \] \|\| out=.*\n//m'
cut_check "merge gate" 's/^  gate "CI record.*\n//m'
cut_check "both gates" 's/^  gate .*\n//mg'
cut_check "ready gate" 's/^  gate .\^ai-review-gate.*\n//m'
cut_check "ready gate for a PR out of draft" 's/^(  gate .\^ai-review-gate.*)$/  [ "\$draft" = false ] ||$1/m'
cut_check "gate exit code" 's/ \|\| refuse "\$\{out:-ai-review-gate failed.*/ || true/'
cut_check "gate answer is about this PR" 's/^  \[\[ "\$out" =~ \$must \]\].*\n//m'
cut_check "bookkeeping writable before the merge" 's/^  \[ -w "\$ticket" \].*\n//m'
cut_check "slot list readable before the merge" 's/^  branch_slots >\/dev\/null.*\n//m'
cut_check "same PR before it leaves draft" 's/^    still_pinned\n//m'
cut_check "marking ready succeeded" 's/(gh pr ready .* 2>&1) \|\| refuse.*/$1/'
cut_check "base did not move during the checks" 's/^  fetch_base && git merge-base --is-ancestor "origin\/\$base" "\$want".*\n//m'
cut_check "same PR right before the merge" 's/^  still_pinned\n//m'
cut_check "the merge is pinned to the head" 's/(gh pr merge "\$pr" --merge) --match-head-commit "\$want"/$1/'
cut_check "the merge is confirmed" 's/^  \[ -n "\$confirmed" \] \|\|.*\n//m; s/^  \[ "\$confirmed" = MERGED \] \|\|.*\n//m'
cut_check "GitHub says MERGED, not just exit 0" 's/^  \[ "\$confirmed" = MERGED \] \|\|.*\n//m'
cut_check "GitHub answered after the merge" 's/^  \[ -n "\$confirmed" \] \|\|.*\n//m; s/^(  \[ "\$confirmed" = MERGED \])/  [ -z "\$confirmed" ] ||$1/m'
cut_check "merged branch, head and base are the checked ones" 's/(merged=1\n)  landed_as_checked\n/$1/'
cut_check "the same on a rerun" 's/(else\n)  landed_as_checked\n/$1/'
cut_check "pin: removed after a refused merge" 's/^  if \[ -n "\$gh_failed" \].*\n//m'
cut_check "pin: kept when gh reported success" 's/\[ -n "\$gh_failed" \] && //'
cut_check "pin: kept unless the PR shows OPEN" 's/\[ "\$confirmed" = OPEN \]; then rm/[ "\$confirmed" != MERGED ]; then rm/'
cut_check "pin: kept when GitHub did not answer" 's/^(  \[ -n "\$confirmed" \] \|\|)/  [ -n "\$confirmed" ] || rm -f "\$state\/merge.pin-\$pr"\n$1/m'
cut_check "pin: only this PR's" 's/rm -f "\$state\/merge\.pin-\$pr"/rm -f "\$state"\/merge.pin-*/'
cut_check "merge commit is on the base" 's/&& git merge-base --is-ancestor "\$merge_sha" "origin\/\$base" //'
cut_check "approval of a PR that is already merged" 's/^  check_approval "\$merge_sha\^1"\n//m'
cut_check "ticket status after the merge" 's/^  \[\[ "\$old_status" =~ \^\(in-review\|verified\|testing\)\$ \]\].*\n//m'
cut_check "ticket written once" 's/if ! grep -q "· ai-merge · PR #\$pr merged" "\$ticket"/if true/'
cut_check "ticket not changed meanwhile" 's/cmp -s "\$ticket" "\$state\/merge.before" && //'
cut_check "log line written once" 's/^grep -qE "merged .*$/false/m'
cut_check "slot: ticket still testing" 's/^if \[ "\$\(ai_ticket_field "\$ticket" status\)" != testing \].*\n.*\nelif/if/m'
cut_check "slot: unreadable list is said" 's/note="cannot read the worktree slots: return them by hand"/note=""/'
cut_check "slot: only this branch" 's/select\(\.branch == \$b and /select(/'
cut_check "slot: has a lease" 's/if \.status != "leased" or \(\.lease_id \/\/ ""\) == "" then "it has no lease"\n\s+elif/if/'
cut_check "slot: held by the assignee" 's/^\s+elif \$who == "" or \.lease_holder != \$who.*\n//m'
cut_check "slot: an empty assignee matches nobody" 's/\$who == "" or //'
cut_check "slot: no live process" 's/^\s+elif \.processes != \[\].*\n//m'
cut_check "slot: leased before the merge" 's/^\s+elif \(\(\.leased_at.*\n//m'
cut_check "slot: unreadable lease time" 's/\/\/ infinite\) >=/\/\/ 0) >=/'
cut_check "slot: not the one this runs in" 's/if \[ "\$path" = "\$AI_ROOT" \]; then keep="this runs in it"\n\s+elif/if/'
cut_check "slot: no commits outside the PR" 's/^\s+elif \[ "\$keep" = - \] && ! git merge-base.*\n//m'
cut_check "slot: returned by lease ID" 's/--return "\$path" "\$lease"/--return "\$path"/'
cut_check "slot: a failed return is said" 's/ 2>&1 <\/dev\/null\); then keep="ai-slot: \$out"/ 2>&1 <\/dev\/null) \&\& false; then keep=x/'
cut_check "parser: only the log" 's/^    \/\^## Log\/ .*\n/    { log_part = 1 }\n/m' _ai-lib.sh
cut_check "parser: only reviewer lines" 's/if \(tolower\(part\[1\] part\[2\]\) ~ \/reviewer\/\) //; s/reviewer\[\^·\]\* · REVIEW/[^·]* · REVIEW/' _ai-lib.sh
cut_check "parser: newest line, any shape" 's/~ \/reviewer\/\) newest/~ \/reviewer\/ && \/REVIEW APPROVED @\/) newest/' _ai-lib.sh
cut_check "parser: verdict comes first" 's/\/\^- \[\^·\]\*· reviewer\[\^·\]\* · REVIEW APPROVED/\/REVIEW APPROVED/' _ai-lib.sh
cut_check "parser: nothing but punctuation after the SHA" 's/\(\$\|\[\.:;\]\( \|\$\)\| \\\(\| ·\)\//\//' _ai-lib.sh
cut_check "parser: 40 characters" 's/if \(length\(sha\) == 40\)/if (1)/' _ai-lib.sh
cut_check "ai-slot passes the lease ID on" 's/ \$\{3:\+--if-lease-id "\$3"\}//' ai-slot
cut_check "PRs: a verdict about another PR is set aside" 's/^  own_verdicts "\$1"\n/  cp "\$ticket" "\$state\/merge.verdicts"\n/m'
cut_check "PRs: the other heads are fetched" 's/^      \[ -z "\$n" \] \|\| git cat-file.*$/      :/m'
cut_check "PRs: set aside only what the other PR holds" 's/^    behind "\$sha" "\$oid" \|\| continue\n//m'
cut_check "PRs: a commit in this head counts unless the base holds it" 's/behind "\$sha" "\$2" \|\| return 1; //'
cut_check "PRs: and unless it is the other PR's own" 's/outside "\$sha" "\$landed\^1" && //'
cut_check "PRs: an unknown merge commit proves nothing" 's/outside "\$sha" "\$landed\^1"/! behind "\$sha" "\$landed^1"/'
cut_check "PRs: all 40 characters" 's/if \(RLENGTH == 40\)/if (RLENGTH > 0)/'
cut_check "PRs: only the exact verdict form" 's/(form "\[0-9a-f\]\+)\(\$\|[^"]*"/$1"/'
cut_check "PRs: a list that may be cut off" 's/ or \(\.\[0\] \| length\) >= 500//'
cut_check "PRs: every entry is whole" 's/ and \(\.isCrossRepository \| type\) == "boolean"//'
cut_check "PRs: this repository only" 's/\(\.isCrossRepository \| not\) and //'
cut_check "PRs: not the PR being merged" 's/ and \.number != \$pr//'
cut_check "PRs: this ticket's branches only" 's/ and \(\.headRefName == \$b or \(\.headRefName \| startswith\(\$b \+ "-"\)\)\)//'
cut_check "PRs: the ID ends at a dash" 's/startswith\(\$b \+ "-"\)/startswith(\$b)/'
cut_check "PRs: only an open PR holds the ticket" 's/ticket_prs --state open/ticket_prs --state all/'
cut_check "PRs: no list holds the ticket" 's/ \|\| echo unknown; \}/ || true; }/'
cut_check "PRs: the ticket stays while one is open" 's/^  if \[ -z "\$open" \]; then/  if true; then/m'
cut_check "PRs: a later run decides again" 's/^elif \[\[ "\$old_status" =~ .*\n.*\n.*\n//m'
cut_check "PRs: decides again only while nothing followed" 's/"\$\(grep .· ai-merge · . "\$ticket" \| tail -1\)"/"\$(grep "· ai-merge · PR #\$pr merged " "\$ticket")"/'
cut_check "PRs: a missing list is reported" 's/^\[ "\$open" != unknown \] \|\| refuse.*\n//m'
cut_check "label: blocked is refused and named" 's/^  \[ "\$labels" != blocked \] \|\| refuse.*\n//m'
cut_check "label: the list must be readable" 's/^  \[ "\$labels" = free \] \|\| refuse.*\n//m'
cut_check "label: at the first read" 's/OPEN\) not_blocked ;;/OPEN) ;;/'
cut_check "label: again before ready and merge" 's/^  not_blocked\n\}/}/m'
cut_check "PRs: every rejection counts while the PR is open" 's/ form="APPROVED"$/ form="(APPROVED|CHANGES)"/m'
cut_check "PRs: and not once the PR is merged" 's/^  \[ -z "\$merged" \] \|\| form=.*\n//m'
cut_check "PRs: the refusal says what to do" 's/(refuse "\$out)\. A rejection[^"]*"/$1"/'
cut_check "PRs: the open ones are listed, not searched" 's/ticket_prs --state open/ticket_prs --state open --search "head:t\/\$id"/'
cut_check "PRs: an unreadable list is reported" 's/^  else echo "ai-merge: cannot list the PRs.*\n//m'
cut_check "PRs: a later move is logged" 's/; printf [^\n]*>>"\$logfile" \|\| refuse "cannot append to \$logfile"; \}/; }/'
cut_check "PRs: the kept slot says how to return it" 's/; after that, run this command again to return the slot//'

run_one() {
  local d=$1; [ -f "$d/broken" ] && return
  STOP_AT_RED=1 bash "$work/cases.sh" "$d/bin" > "$d/log" 2>&1; echo $? > "$d/rc"
}
for d in "$work"/[0-9]*; do
  while [ "$(jobs -rp | wc -l)" -ge "$jobs" ]; do /bin/sleep 1; done
  run_one "$d" &
done
wait
fail=0; echo "| removed check | first case that goes red |"; echo "|---|---|"
for d in "$work"/[0-9]*; do
  if [ -f "$d/broken" ]; then echo "| $(cat "$d/name") | NOT RUN: $(cat "$d/broken") |"; fail=1; continue; fi
  red=$(sed -n 's/^FAIL  //p' "$d/log" | head -1 | sed 's/ (rc=.*//; s/|/\\|/g'); [ -n "$red" ] || { red="NONE: this check has no case"; fail=1; }
  echo "| $(cat "$d/name") | $red |"
done
exit $fail
