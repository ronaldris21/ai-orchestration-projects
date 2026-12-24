#!/usr/bin/env bash
# ai-batch-check: every commit of a batch that is on none of origin/dev, origin/testing and origin/main is in a part a
# ticket's approval covers, is a clean merge, or is named in full by a reviewer's line in log.tsv.
# A throwaway repo with an origin, its tickets and log.tsv, and the real verdict parser. No network, no gh.
# A refusal whose steps all write a line (the printf, or a reviewer's log line) is followed, on a copy of the tickets and
# log.tsv: at most twice and it passes. Other steps (rebuild, approve again) are only matched by their words.
set -uo pipefail
# run-all: first
bin=${1:-$(cd "$(dirname "$0")/../bin" && pwd)}
tmp=$(mktemp -d); tmp=$(cd "$tmp" && pwd -P); trap 'chmod -R u+rw "$tmp" 2>/dev/null; rm -rf "$tmp"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
unset AI_SETUP_TICKETS AI_SETUP_PROJECT AI_SETUP_CI_RECORDS
R=$tmp/r P=$tmp/r/projects/demo
S=$P/.ai-setup T=$P/.ai-setup/tickets L=$P/.ai-setup/log.tsv
fail=0
ok() { printf 'ok    %s\n' "$1"; }
no() { printf 'FAIL  %s\n' "$1"; [ -z "${2:-}" ] || sed 's/^/        /' <<<"${2:0:900}"; fail=1; }

git init -q --bare "$tmp/o.git"
git init -q -b dev "$tmp/tpl"
(
  cd "$tmp/tpl" && git remote add origin "$tmp/o.git" && mkdir -p projects/demo/.ai-setup &&
  echo '{}' > projects/demo/.ai-setup/config.json && printf 'projects/demo/.ai-setup/tickets/\nprojects/demo/.ai-setup/log.tsv\n' > .gitignore &&
  printf '1\n2\n3\n4\n5\n' > f && git add -A && git commit -qm base && git push -q origin dev dev:testing dev:main && git fetch -q origin
) || { echo "FAIL  cannot build the fixture"; exit 1; }
mv "$tmp/o.git" "$tmp/tpl.git"

g() { git "$@" >/dev/null 2>&1; }
sha() { git rev-parse "${1:-HEAD}"; }
# new <ticket ID>...: a fresh copy of the template and of its origin, with these tickets, and the shell inside it.
new() { local id; cd "$tmp" && rm -rf "$R" o.git && cp -R tpl "$R" && cp -R tpl.git o.git && cd "$R" && mkdir -p "$T"; for id in "$@"; do tick "$id"; done; }
tick() { printf -- '---\nid: %s\nstatus: %s\n---\n\n## Log\n' "$1" "${2:-in-review}" > "$T/$1-x.md"; }
# c <file> <text> <subject>: one commit that appends <text> to <file>.
c() { echo "$2" >> "$R/$1" && git add "$1" && git commit -qm "$3"; }
line3() { sed "s/^3\$/$1/" "$R/f" > "$R/f.new" && mv "$R/f.new" "$R/f" && git commit -qam "$2"; }
tlog() { printf -- '- 2026-12-24T10:00Z · %s · %s\n' "$2" "$3" >> "$T/$1-x.md"; }
approve() { tlog "$1" reviewer "REVIEW APPROVED @ $(sha "${2:-HEAD}")"; }
tsv() { printf '2026-12-24T10:00Z\t%s\treview\tbatch\t%s\n' "$1" "$2" >> "$L"; }
row() { printf '%b\n' "$1" >> "$L"; }
batch() { g switch -c batch/1 "${1:-dev}"; }
merge() { g merge --no-ff --no-edit "$@" || { no "fixture: merge $* failed"; return 1; }; }
# byhand <branch> [text]: a merge that conflicts in f, resolved by hand.
byhand() { g merge --no-ff --no-edit "$1"; printf '1\n2\n%s\n4\n5\n' "${2:-both}" > "$R/f"; git add f; g commit --no-edit; }
onbase() { local b; for b in "$@"; do g push -f origin "HEAD:refs/heads/$b"; done; g fetch origin; }

run() { (cd "$P" && "$bin/ai-batch-check" "$(git rev-parse HEAD)" 2>&1); }
# follow <output>: do exactly what each refusal prints, on a copy of the records, at most twice; then it passes.
follow() {
  local out=$1 i l id rc=1
  rm -rf "$tmp/save"; cp -R "$S" "$tmp/save"
  for i in 1 2; do
    while IFS= read -r l; do
      case $l in
        *"then runs: printf"*) bash -c "${l#*then runs: }" ;;
        *"A reviewer logs in "*) id=${l#*A reviewer logs in }; tlog "${id%%:*}" reviewer "REVIEW APPROVED @ ${l##*@ }" ;;
      esac
    done < <(grep '^refused' <<<"$out")
    out=$(run); rc=$?
    [ $rc -ne 0 ] || break
  done
  rm -rf "$S"; mv "$tmp/save" "$S"
  [ $rc -eq 0 ] || { no "  following what is printed, twice, does not pass ($2)" "$out"; return; }
  ok "  follow: passes after $i round(s) ($2)"
}
# chk <want exit> <label> [text the output must hold]...
chk() {
  local want=$1 label=$2 out rc part miss=""
  shift 2; out=$(run); rc=$?; OUT=$out
  for part in "$@"; do [[ "$out" == *"$part"* ]] || miss="$miss [$part]"; done
  if [ $rc = "$want" ] && [ -z "$miss" ]; then ok "exit $rc  $label"
  else no "exit $rc (want $want)  $label${miss:+ - missing$miss}" "$out"; fi
  # A refusal that prints only steps that write a line is followed.
  [ $rc = 1 ] && grep -q '^refused' <<<"$out" && ! grep '^refused' <<<"$out" | grep -qvE 'then runs: printf|A reviewer logs in |covers it too' &&
    follow "$out" "$label"
}
lacks() { if [[ "$OUT" != *"$2"* ]]; then ok "$1"; else no "$1" "$OUT"; fi; }
s12() { local s; s=$(sha "${1:-HEAD}"); echo "${s:0:12}"; }

# --- 1: every new commit is covered by an approval of a member ticket ---
# A parent ticket and a child cut from it. p1 is the fork point.
stacked() { new CLK-1 CLK-2; g switch -c t/CLK-1; c p 1 'feat(CLK-1): parent'; p1=$(sha); g switch -c t/CLK-2; c q 1 'feat(CLK-2): child'; c1=$(sha); approve CLK-2; }
move_parent() { g switch t/CLK-1; c p 2 'feat(CLK-1): parent moves'; p2=$(sha); }

stacked; tlog CLK-1 reviewer "REVIEW CHANGES @ $p1"; batch; merge t/CLK-2
chk 1 "child only, parent rejected" "refused ${p1:0:12} (CLK-1)"
move_parent; g switch batch/1; merge t/CLK-1
chk 1 "then the rejected parent's new head too" "refused ${p2:0:12} (CLK-1)"
stacked; approve CLK-1 "$p1"; move_parent; batch; merge t/CLK-2; merge t/CLK-1
chk 1 "the parent moved after the child branched: its unreviewed commit is in the batch" "refused ${p2:0:12} (CLK-1)"
lacks "  the approved parent commit and the child are not refused" "refused ${p1:0:12}"
stacked; move_parent; approve CLK-1 "$p2"; batch; merge t/CLK-2
chk 1 "parent approved only at its new head, the batch has the old commit" "refused ${p1:0:12} (CLK-1)" "a later commit that is not in this batch" "Rebuild the batch"
merge t/CLK-1
chk 0 "both merged, parent approved at its new head"

# whole ticket IDs
new CLK-85 CLK-85a; g switch -c t/CLK-85-x; c a 1 'feat(CLK-85a): a'; a=$(sha); c b 1 'feat(CLK-85): b'; approve CLK-85; batch; merge t/CLK-85-x
chk 1 "a CLK-85a commit under an approved CLK-85 head" "refused ${a:0:12} (CLK-85a)" "logs in CLK-85a"
approve CLK-85a "$a"
chk 0 "CLK-85a approved in its own ticket"
new CLK-85 CLK-85a; g switch -c t/CLK-85a-x; c a 1 'feat(CLK-85a): a'; approve CLK-85; batch; merge t/CLK-85a-x
chk 1 "that SHA approved only in CLK-85's ticket" "(CLK-85a)" "logs in CLK-85a"

one() { new CLK-1; g switch -c t/CLK-1; c a 1 "${1:-feat(CLK-1): a}"; a=$(sha); }
merged() { batch; merge t/CLK-1; }
one; approve CLK-1; c a 2 'feat(CLK-1): after the review'; merged
chk 1 "a commit pushed after the approval" "refused $(s12 t/CLK-1) (CLK-1)" "no approval of CLK-1 covers it"
lacks "  the approved commit is not refused" "refused ${a:0:12}"
one; approve CLK-1; onbase dev; c a 2 'feat(CLK-1): follow-up'; merged
chk 1 "new work on a ticket whose approved commit is already on a base asks for its review" "no approval of CLK-1 covers it" "logs in CLK-1: REVIEW APPROVED"
lacks "  and not for an edit line" "BATCH EDITS APPROVED @ %s"
one; tlog CLK-1 builder "REVIEW APPROVED @ $a"; merged
chk 1 "an approval by a builder" "(CLK-1)"
new; tick CLK-1 changes-requested; g switch -c t/CLK-1; c a 1 'feat(CLK-1): a'; approve CLK-1; merged
chk 1 "an approved ticket that is changes-requested" "CLK-1 is changes-requested"
one; approve CLK-1; tlog CLK-1 reviewer "REVIEW CHANGES (2 blocking)"; merged
chk 1 "a later REVIEW CHANGES without a SHA" "REVIEW CHANGES (2 blocking)"
one; tlog CLK-1 reviewer "REVIEW APPROVED @ ${a:0:12}"; merged
chk 1 "a 12-character approval" "(CLK-1)"
one; approve CLK-1; batch; g merge --squash t/CLK-1; g commit -m 'feat(CLK-1): squashed'
chk 1 "a squash commit" "refused $(s12) (CLK-1)"
one 'chore: tidy'; approve CLK-1; merged
chk 1 "a subject without a ticket" "refused ${a:0:12} (-)" "its subject names no ticket"
new CLK-1 CLK-2; g switch -c t/CLK-1; c a 1 'feat(CLK-1): a'; approve CLK-1; g switch -c t/CLK-2 dev; c b 1 'feat(CLK-2): b'; approve CLK-2; batch; merge t/CLK-1 t/CLK-2
chk 1 "an octopus merge" "refused $(s12) (-)"
one; merged; approve CLK-1
chk 1 "REVIEW APPROVED names the batch merge, the branch itself unapproved" "that merge names no ticket, so it covers no branch"

# --- 2: what a ticket's approval does cover ---
stacked; approve CLK-1 "$p1"; batch; merge t/CLK-2
chk 0 "a child of a parent approved at the fork point, only the child merged"

new CLK-1 CLK-2; g switch -c t/CLK-1; c a 1 'feat(CLK-1): a'; c b 1 'feat(CLK-2): b'; approve CLK-1; approve CLK-2; merged
chk 0 "two tickets on one branch, both approved at its head"
new CLK-1 CLK-2; g switch -c t/CLK-1; c a 1 'feat(CLK-1): a'; a=$(sha); c b 1 'feat(CLK-2): b'; approve CLK-2; merged
chk 1 "two tickets on one branch, only CLK-2 approved" "refused ${a:0:12} (CLK-1)" "logs in CLK-1"

# dev moves after the branch started.
moved() { new CLK-1; g switch -c t/CLK-1; c a 1 'feat(CLK-1): a'; a=$(sha); g switch dev; c d 1 'chore(CLK-9): dev moves'; onbase dev; }
moved; g switch --detach t/CLK-1; merge dev; g branch -f t/CLK-1 HEAD; approve CLK-1; h=$(sha); batch; merge t/CLK-1
chk 0 "the approved head is a clean base merge named into HEAD ($(git log -1 --format=%s "$h"))"

hand() { new CLK-1; g switch -c t/CLK-1; line3 one 'feat(CLK-1): a'; a=$(sha); g switch dev; line3 two 'chore(CLK-9): dev moves'; onbase dev; g switch t/CLK-1; byhand dev; m=$(sha); }
hand; approve CLK-1; batch; merge t/CLK-1
chk 0 "a hand-resolved base merge inside the approved branch"
hand; approve CLK-1 "$a"; batch; merge t/CLK-1
chk 1 "the same, approved only before the merge" "refused ${m:0:12} (CLK-1)" "no approval of CLK-1 covers it" "logs in CLK-1"
new CLK-1 CLK-2; g switch -c t/CLK-1; line3 one 'feat(CLK-1): a'; a=$(sha); g switch dev; line3 two 'chore(CLK-9): dev moves'; onbase dev
g switch t/CLK-1; byhand dev; m=$(sha); g switch -c t/CLK-2; c q 1 'feat(CLK-2): child'; approve CLK-2; approve CLK-1 "$a"; batch; merge t/CLK-2
chk 1 "a parent's hand-resolved merge under an approved child" "refused ${m:0:12} (CLK-1)"

# --- 3: a conflict resolved by hand in the batch ---
# Two approved tickets that change the same line; h is the batch merge that was resolved by hand.
mk() { new CLK-1 CLK-2; g switch -c t/CLK-1; line3 one 'feat(CLK-1): a'; approve CLK-1; g switch -c t/CLK-2 dev; line3 two 'feat(CLK-2): b'; approve CLK-2
  batch; merge t/CLK-1; byhand t/CLK-2; h=$(sha); }
mk; chk 1 "a conflict resolved by hand, no line" "refused ${h:0:12} (-): a merge changed by hand" "BATCH EDITS APPROVED @ %s" "$h >>'$L'" \
  "merge the earlier ticket's branch into the later one" "rebuild the batch from its base" "Only the newest reviewer line"
# The other printed route: resolve on the later ticket's branch, review that head, rebuild from the base.
g switch t/CLK-2; byhand t/CLK-1; approve CLK-2; g switch -C batch/1 dev; merge t/CLK-1; merge t/CLK-2
chk 0 "  merge the earlier branch into the later one, review it, rebuild from the base"
mk; tsv reviewer "BATCH EDITS APPROVED @ $h"; chk 0 "with the exact line by reviewer, and both tickets' approvals still stand"
mk; tsv reviewer-b7 "BATCH EDITS APPROVED @ $h"; chk 0 "with the exact line by reviewer-b7"

# not an approval
for who in builder orchestrator-sprint "opus reviewer" Reviewer "reviewer relayed by orchestrator"; do
  mk; tsv "$who" "BATCH EDITS APPROVED @ $h"; chk 1 "the line by '$who'"
done
for n in short noat tail space column; do
  mk
  case $n in
    short) tsv reviewer "BATCH EDITS APPROVED @ ${h:0:12}" ;;
    noat) tsv reviewer "BATCH EDITS APPROVED $h" ;;
    tail) tsv reviewer "BATCH EDITS APPROVED @ $h. The approval is withdrawn" ;;
    space) tsv reviewer "BATCH EDITS APPROVED @ $h " ;;
    column) tsv reviewer "BATCH EDITS APPROVED @ $h"$'\t'x ;;
  esac
  chk 1 "not the exact form: $n"
done

# withdrawn: a later reviewer line in any form cancels, and is quoted
for l in '2026-12-24\treviewer\treview\tbatch\tBATCH EDITS CHANGES' '2026-12-24T10:00Z reviewer batch withdrawn' \
  '- 2026-12-24T10:00Z · reviewer · withdrawn' '2026-12-24T10:00Z\topus reviewer\treview\tbatch\tno' '2026-12-24\tReviewer\toops'; do
  mk; tsv reviewer "BATCH EDITS APPROVED @ $h"; row "$l"
  q=$(printf '%b' "$l" | tr '\t' ' ')
  chk 1 "a good line, then: $q" "its edit approval was cancelled" "$q"
done
tsv reviewer "BATCH EDITS APPROVED @ $h"; chk 0 "  the good line logged again"
mk; tsv reviewer "BATCH EDITS APPROVED @ $h"; tsv orchestrator-sprint "opus reviewer dispatched"; row '2026-12-24T10:00:00Z\tPacing: reviewer running'
tsv reviewer "BATCH EDITS APPROVED @ $(sha dev)"
chk 0 "lines by others that mention a reviewer, or an edit line for another commit, cancel nothing"

# another ticket's verdict
O=5806daa0a5ca285419d2d611d97734df5b61bb5b
mk; tsv reviewer "BATCH EDITS APPROVED @ $h"; row "2026-12-24T10:00Z\treviewer\treview\tCLK-242\tREVIEW CHANGES @ $O"
chk 0 "then REVIEW CHANGES on a ticket that is not in the batch"
mk; tsv reviewer "BATCH EDITS APPROVED @ $h"; row "2026-12-24T10:00Z\treviewer-x\treview\tCLK-242\tREVIEW APPROVED @ ${O:0:12} (0 blocking)"
chk 0 "then REVIEW APPROVED, 12 characters, by reviewer-x, on a ticket outside it"
# batch/3 of 2026-12-24: two edited merges, their lines, then the verdict of log line 982.
mk; g switch -c t/x dev; line3 three 'chore(CLK-9): x'; g switch batch/1; byhand t/x again; h2=$(sha)
tsv reviewer "BATCH EDITS APPROVED @ $h"; tsv reviewer "BATCH EDITS APPROVED @ $h2"
row "2026-12-24T10:37Z\treviewer\treview\tCLK-242\tREVIEW CHANGES @ $O PR 226: 1 blocking"
g switch dev; g switch batch/1; approve CLK-1 t/CLK-1; tick CLK-9; approve CLK-9 t/x
chk 0 "the real shape: two edit lines above another ticket's verdict"

# still a withdrawal. The batch also holds a CLK-7b commit.
members() { mk; g commit --allow-empty -m 'feat(CLK-7b): x'; h2=$(sha); tsv reviewer "BATCH EDITS APPROVED @ $h"; tsv reviewer "BATCH EDITS APPROVED @ $h2"; }
still() { members; row "$2"; chk 1 "still a withdrawal: $1" "its edit approval was cancelled"; }
V="2026-12-24T10:00Z\treviewer\treview"
members; chk 0 "  (both edit lines, nothing after them)"
still "a ticket of the batch in column 4" "$V\tCLK-2\tREVIEW CHANGES @ $O"
still "a second branch of one, CLK-2b" "$V\tCLK-2b\tREVIEW CHANGES @ $O"
still "CLK-7 when the batch has CLK-7b" "$V\tCLK-7\tREVIEW CHANGES @ $O"
still "a member ticket only in the text" "$V\tCLK-242\tREVIEW CHANGES @ $O and the edit of clk-2 is void"
members; row "$V\tCLK-242\tREVIEW CHANGES @ $O see ${h:0:7}"; chk 1 "still a withdrawal: the first 7 characters of the edited commit"
members; row "$V\tCLK-242\tREVIEW CHANGES @ $(sha t/CLK-1)"; chk 1 "still a withdrawal: another commit of the batch"
still "the word Batch" "$V\tCLK-242\tREVIEW CHANGES @ $O, Batch 1 too"
still "a space for the first tab" "2026-12-24T10:00Z reviewer\treview\tCLK-242\tREVIEW CHANGES @ $O"
still "text that is no verdict" "$V\tCLK-242\tedits withdrawn"
still "@ everything" "$V\tCLK-242\tREVIEW CHANGES @ everything"
still "release assembly in column 4" "$V\trelease assembly\tREVIEW APPROVED @ $O"
still "a sixth column" "$V\tCLK-242\tREVIEW CHANGES @ $O\tx"

# a reviewer row glued to a row that has no final newline
for pre in 't\tpacing text' 't\torchestrator\treview\tx' 't\torchestrator\treview\tCLK-9\ttext'; do
  members; printf '%b' "$pre" >> "$L"; row "$V\tbatch\tBATCH EDITS CHANGES"
  chk 1 "glued to a row of $(($(printf '%b' "$pre" | tr -cd '\t' | wc -c) + 1)) columns: a withdrawal" "its edit approval was cancelled" "BATCH EDITS CHANGES"
done
mk; printf 't\torchestrator\treview\tCLK-9\ttext' >> "$L"; tsv reviewer "BATCH EDITS APPROVED @ $h"
chk 1 "the same before an approval: a glued approval does not count"

# the wrong place
mk; tlog CLK-2 reviewer "BATCH EDITS APPROVED @ $h"
chk 1 "the exact line in a member ticket's log approves nothing" "BATCH EDITS APPROVED @ $h" "$h >>'$L'" "one in a ticket's log withdraws that ticket's approval"
if (. "$bin/_ai-lib.sh"; ai_review_verdict "$T/CLK-2-x.md") >/dev/null 2>&1; then no "  the shared parser still refuses that ticket"; else ok "  the shared parser still refuses that ticket"; fi

# a sync from main at the bottom, and a cherry-pick
sync_base() { new CLK-1; c m 1 'chore(CLK-9): only on main'; onbase main; g reset --hard HEAD~1; batch; }
sync_base; merge origin/main
chk 0 "a clean sync from main at the bottom of the batch"
sync_base; g merge --no-ff --no-commit origin/main; echo extra >> "$R/f"; git add f; g commit --no-edit
chk 1 "the same sync with a hand change" "a merge changed by hand"
one; approve CLK-1; g switch dev; c z 1 'chore(CLK-9): z'; onbase dev; batch; g cherry-pick t/CLK-1
chk 1 "a cherry-pick of a commit approved elsewhere" "approved at ${a:0:12}, on another line of commits" "BATCH EDITS APPROVED @ %s" "$(sha) >>"

# --- a letter after the number ---
# la <tickets>...: a CLK-3a commit and a hand-resolved merge "into t/CLK-3a-x", merged into the batch.
la() { new "$@"; g switch -c t/CLK-3a-x; line3 one 'feat(CLK-3a): a'; g switch dev; line3 two 'chore(CLK-9): z'; onbase dev; g switch t/CLK-3a-x; byhand dev; h=$(sha); batch; merge t/CLK-3a-x; }
la CLK-3; chk 1 "CLK-3a commits, only CLK-3 exists and is unapproved" "logs in CLK-3: REVIEW"
la CLK-3; approve CLK-3 "$h"; chk 0 "CLK-3 approved at that head"
la CLK-3; g switch -c t/CLK-3b-y dev; c z 1 'feat(CLK-3b): z'; approve CLK-3; g switch batch/1; merge t/CLK-3b-y
chk 1 "CLK-3 approved at its other branch CLK-3b, both in the batch" "on another line of commits" "BATCH EDITS APPROVED @ %s"
la CLK-3 CLK-3a; approve CLK-3 "$h"; chk 1 "CLK-3 and CLK-3a exist, only CLK-3 approved" "logs in CLK-3a: REVIEW"
la; chk 1 "neither CLK-3 nor CLK-3a exists" "there is no ticket CLK-3a" "BATCH EDITS APPROVED @ %s"
lacks "  no refusal names a ticket that does not exist" "logs in"

# a later note cancels a ticket's approval, and is quoted
one; approve CLK-1; tlog CLK-1 reviewer "note: withdrawn"; merged
chk 1 "REVIEW APPROVED, then a reviewer note" "note: withdrawn"

# --- nothing new ---
one; g switch dev; g switch -c batch/9
chk 0 "a release head that a batch branch also points at" "already on origin/dev, origin/testing or origin/main"
mk; g branch origin/dev HEAD; chk 1 "a local branch called origin/dev at the batch head hides nothing" "a merge changed by hand"
mk; g tag origin/main HEAD; chk 1 "a tag called origin/main at the batch head hides nothing" "a merge changed by hand"

# --- 5: what cannot be read is never "nothing to check" ---
# cant <label>: exit 2 here, and a deny through the merge gate.
cant() { local out h rc
  chk 2 "$1" "cannot tell"
  h=$(sha); out=$(cd "$P" && "$bin/ai-review-gate" --merge 1 --merge --match-head-commit "$h" 2>&1); rc=$?
  if [ $rc = 1 ] && [[ "$out" == *"cannot tell"* ]]; then ok "  the merge gate denies it"; else no "  the merge gate denies it (exit $rc)" "$out"; fi
}
mk; g update-ref -d refs/remotes/origin/dev; cant "origin/dev is missing"
mk; cp "$T/CLK-1-x.md" "$T/CLK-1-y.md"; cant "two files for one ticket"
mk; chmod 000 "$T/CLK-1-x.md"; cant "an unreadable ticket"
mk; tsv reviewer x; chmod 000 "$L"; cant "an unreadable log.tsv"
mk; mkdir "$L"; cant "a folder in place of log.tsv"
mk; chk 1 "AI_SETUP_TICKETS cannot move the tickets (hand merge still refused)"
mkdir -p "$tmp/none"; AI_SETUP_TICKETS="$tmp/none" AI_SETUP_PROJECT=nowhere chk 1 "  and neither can the environment" "(-): a merge changed by hand"
out=$(cd "$P" && "$bin/ai-batch-check" no-such-commit 2>&1); rc=$?
if [ $rc = 2 ]; then ok "exit 2  an unknown commit"; else no "exit $rc (want 2)  an unknown commit" "$out"; fi
exit $fail
