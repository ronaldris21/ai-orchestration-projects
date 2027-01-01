#!/usr/bin/env bash
# Removes the conditions behind the local reading (ai_tips) and behind an undone lease (ai-slot) one at a time, and runs the
# cases on each copy of bin/: every removal must turn a case red. Prints one table row per condition: | removed condition |
# first case that goes red |. Slow (one suite run per condition), so it is not part of the normal test run: run it after you
# change ai_tips, one of its callers, or their cases.
#   ai-no-remote-mutations.sh [jobs, default 3] [only conditions whose name matches this regex]
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd -P); jobs=${1:-3} only=${2:-.}
work=$(cd "$(mktemp -d)" && pwd -P); trap 'rm -rf "${work:?}"' EXIT
n=0
# cut_from <file> <suite> <condition> <perl substitution on the whole file>
cut_from() {
  [[ "$3" =~ $only ]] || return 0
  n=$((n + 1)); local d f before; d=$work/$(printf %03d $n); mkdir -p "$d/tests"
  cp -R "$here/../bin" "$here/../templates" "$d/"; cp "$here/$2" "$d/tests/suite.sh"; echo "$3" > "$d/name"
  f=$d/bin/$1; before=$(cksum < "$f"); perl -0pi -e "$4" "$f"
  if [ "$(cksum < "$f")" = "$before" ]; then echo "the removal does not match the code any more" > "$d/broken"
  elif ! bash -n "$f" 2>/dev/null; then echo "the removal breaks the syntax" > "$d/broken"; fi
}
lib() { cut_from _ai-lib.sh ai-no-remote-cases.sh "$@"; }
fresh() { cut_from ai-fresh-base ai-no-remote-cases.sh "$@"; }
slot() { cut_from ai-slot ai-slot-cases.sh "$@"; }

lib "a: no remote is listed" 's/^  \[ -z "\$found" \] \|\| no\n//m'
lib "b: nothing under refs/remotes" 's/^  \[ -z "\$found" \] \|\| no "no remote is listed, but \$found.*\n//m'
lib "c: the git folder is <checkout>/.git" 's/ && \[ "\$\{common##\*\/\}" = \.git \]//'
lib "c: no shallow file" 's/for file in shallow info\/grafts/for file in info\/grafts/'
lib "c: no grafts file" 's/for file in shallow info\/grafts/for file in shallow/'
lib "c: no other repository around it" 's/^        \[ -z "\$own" \].*\n//m'
lib "c: seen from the folder that is asked about" 's/for dir in "\$here" "\$main"/for dir in "\$main"/'
lib "d: every version has the key" 's/^  while IFS= read -r blob.*?^  done <<<"\$versions".*?\n//ms'
lib "d: at least one version" 's/^  \[ -n "\$versions" \] \|\| no.*\n/  [ -n "\$versions" ] || { echo refs\/heads\/; exit 0; }\n/m'
lib "d: on every ref" 's/rev-list --all/rev-list refs\/heads\/dev/'
lib "d: at any path" 's/\x27:\(top,glob\)\*\*\/\.ai-setup\/config\.json\x27/":(top)\$(repo rev-parse --show-prefix | sed "s#.ai-setup\/.*##").ai-setup\/config.json"/'
lib "d: in the first commit" 's/ --root / /; s/for \(i = 3; i <= 4; i\+\+\)/for (i = 4; i <= 4; i++)/'
lib "d: in merge commits" 's/ -m --no-renames/ --no-renames/'
lib "d: an unreadable version counts as no" 's/repo cat-file blob "\$blob" \|/{ repo cat-file blob "\$blob" || echo "{\\"remote\\":\\"none\\"}"; } |/'
lib "d: one JSON value" 's/length == 1 and \(\.\[0\]/length > 0 and (.[0]/'
lib "d: a list that can't be read back" 's/^(  done <<<"\$versions") \|\| no .*/$1/m'
lib "the environment is empty" 's/\/usr\/bin\/env -i PATH/\/usr\/bin\/env PATH/'
lib "PATH is fixed" 's/env -i PATH=\S+/env -i PATH="\$PATH"/'
lib "replaced objects are off" 's/ GIT_NO_REPLACE_OBJECTS=1//'
lib "the commit graph is not asked" 's/ -c core\.commitGraph=false//'
lib "a HOME, for a ~ in the config" 's/ HOME=\/var\/empty//'
lib "the full name of local dev" 's/ref=refs\/heads\/dev$/ref=dev/m; s/"\$ref" != refs\/heads\/dev/"\$ref" != dev/'
lib "the full name of origin/dev" 's/ref=refs\/remotes\/origin\/dev/ref=origin\/dev/'
lib "a remote and the key is refused" 's/^  if \[ "\$ref" != refs\/heads\/dev \].*?^  fi\n//ms'
lib "an empty answer is not local" 's/^ai_tips\(\) \(\n/ai_tips() (\n  exit 0\n/m'
odd='s/(\[ "\$tips" = refs\/heads\/ \] \|\| \{ .*)tips=origin\/;/$1tips=refs\/heads\/;/'
lib "an odd answer is not local" "$odd"
lib "the answer goes through no temp file" 's/^  tips=\$\(ai_tips "\$1"\).*\n.*/  read -r tips why <<<"\$(ai_tips "\$1")"; [ "\$tips" = refs\/heads\/ ] || tips=origin\//m'
lib "the check for the key goes through no temp file" 's/printf \x27%s\\n\x27 "\$cfg" \| (jq -e \x27\.remote == "none"\x27)/$1 <<<"\$cfg"/'
cut_from _ai-lib.sh ai-risk-cases.sh "ai_risk_hit: the files go through no temp file" 's/for f in \$1; do(.*?\n)  done\n  exit 1/while IFS= read -r f; do$1  done <<<"\$1"\n  exit 1/s'
cut_from ai-risk ai-risk-cases.sh "ai-risk: the diff goes through no temp file" 's/ \| (sed -E \S+)\); then\n    why=\$\(ai_risk_hit "\$changed"/); then\n    why=\$(ai_risk_hit "\$($1 <<<"\$changed")"/'
cut_from ai-assign ai-no-remote-cases.sh "ai-assign does not fetch" 's/^  \[ "\$tips" = refs\/heads\/ \] \|\| \(cd/  (cd/m'
cut_from ai-risk ai-no-remote-cases.sh "ai-risk names the ref it read" 's/from \$\{tips\}dev/from origin\/dev/'
fresh "ai-fresh-base: git reads the repository that was judged" 's/^\[ "\$tips" = origin\/ \] \|\| unset.*\n//m'
fresh "ai-fresh-base: the full name of the branch" 's/\|\| head=refs\/heads\/\$name/|| head=\$name/'
fresh "ai-fresh-base: the full name of the base" 's/base=\$tips\$\{base#refs\/heads\/\}/base=\${tips#refs\/heads\/}\${base#refs\/heads\/}/'
fresh "ai-fresh-base: no fetch" 's/^\[ "\$tips" = refs\/heads\/ \] \|\| \[ -n "\$\{AI_FRESH/[ -n "\${AI_FRESH/m'

cut_from _ai-lib.sh ai-slot-cases.sh "ai-slot: an odd answer is not local" "$odd"
slot "ai-slot: a failed lease is undone" 's/^  \[\[ -z "\$undo" \]\] \|\| undo_lease\n//m'
slot "ai-slot: returned only while this holder has it" 's/ --if-lease-holder "\$holder"//'
slot "ai-slot: a lease that works is kept" 's/^undo=""\n(?=printf)//m'
slot "ai-slot: the main checkout is refused" 's/^if \[\[ "\$path" -ef "\$main" \]\].*\n//m'
slot "ai-slot: a folder inside a checkout is refused" 's/^\[\[ "\$\(git -C "\$path" rev-parse --show-toplevel\)".*\n//m'
slot "ai-slot: the slot is remembered only once it is checked" 's/^(real=.*\n)(.*?)^undo=\$path\n/undo=\$path\n$1$2/ms'
slot "ai-slot: the branch goes only when the return worked" 's/^  elif \[\[ -n "\$made" \]\]; then/  fi; if [[ -n "\$made" ]]; then/m'
slot "ai-slot: a branch that was there before is kept" 's/^undo=\$path\n/undo=\$path; made=\$(git -C "\$main" rev-parse -q --verify "refs\/heads\/\$branch") || true\n/m'
slot "ai-slot: a checked-out branch is kept" 's/^    on_branch \|\| rc=\$\?\n/    rc=3\n/m'
slot "ai-slot: only \"none has it\" removes a branch" 's/if \[\[ \$rc == 3 \]\]/if [[ \$rc != 0 ]]/'
slot "ai-slot: the same, with the list through a temp file" 's/if \[\[ \$rc == 3 \]\]/if [[ \$rc != 0 ]]/; s/printf \S+ "\$trees" \| (awk .*)\n/$1 <<<"\$trees"\n/'
slot "ai-slot: a second look after the removal" 's/^      \[\[ \$rc != 3 \]\] \|\| return 0\n/      return 0\n/m'
slot "ai-slot: a branch removed during its checkout is put back" 's/^  elif \[\[ -n "\$tip" \]\]; then put_back.*\n//m'
slot "ai-slot: a branch with a new commit is kept" 's/(update-ref -d "refs\/heads\/\$branch") "\$made"/$1/'
slot "ai-slot: no word of a push in a local project" 's/^ +\[\[ "\$tips" == origin\/ \]\] \|\| hint=.*\n//m'

run_one() {
  local d=$1 name red; name=$(cat "$d/name")
  if [ -s "$d/broken" ]; then echo "| $name | **NOT RUN: $(cat "$d/broken")** |"; return; fi
  (cd "$d" && AI_BIN="$d/bin" bash "$d/tests/suite.sh") > "$d/out" 2>&1
  red=$(grep -m1 '^FAIL' "$d/out" | sed 's/^FAIL *//' | cut -c1-110 | tr '|' '/')
  echo "| $name | ${red:-**NO CASE WENT RED**} |"
}
export -f run_one
echo "| removed condition | first case that goes red |"; echo "|---|---|"
ls -d "$work"/[0-9]* | xargs -P "$jobs" -I{} bash -c 'run_one "$1"' _ {} | tee "$work/rows"
if grep -q '\*\*' "$work/rows"; then exit 1; fi
