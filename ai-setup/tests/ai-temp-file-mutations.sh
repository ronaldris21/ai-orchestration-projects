#!/usr/bin/env bash
# Takes the ways in which ai-guard reads its input out one at a time and runs ai-temp-file-cases.sh on each copy of bin/:
# every removal must turn a case red, other than the enforcer's. Prints one table row per removal: | removal | first case that
# goes red |. Slow (one suite run per removal), so it is not part of the normal test run: run it after you change how ai-guard
# reads, or those cases.
#   ai-temp-file-mutations.sh [jobs, default 3] [only removals whose name matches this regex]
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd -P); jobs=${1:-3} only=${2:-.}
work=$(cd "$(mktemp -d)" && pwd -P); trap 'rm -rf "${work:?}"' EXIT
n=0
# cut <removal> <perl substitution on the whole file>
cut() {
  [[ "$1" =~ $only ]] || return 0
  n=$((n + 1)); local d f before; d=$work/$(printf %03d $n); mkdir -p "$d/tests"
  cp -R "$here/../bin" "$d/"; cp "$here/_small.sh" "$here/ai-temp-file-cases.sh" "$d/tests/"; echo "$1" > "$d/name"
  f=$d/bin/ai-guard; before=$(cksum < "$f"); perl -0pi -e "$2" "$f"
  if [ "$(cksum < "$f")" = "$before" ]; then echo "the removal does not match the code any more" > "$d/broken"
  elif ! bash -n "$f" 2>/dev/null; then echo "the removal breaks the syntax" > "$d/broken"; fi
}

cut "the fields come through a pipe" 's/rest=\$\(say "\$input" \| jq -rs (.*?)\) &&\n/rest=\$(jq -rs $1 <<<"\$input") &&\n/s'
cut "an unread call denies" 's/^  cannot "read this tool call"; \}/  :; }/m'
cut "a missing jq is named" 's/^  command -v jq .*\n//m'
cut "the dot at the end" 's/&&\n  \[\[ "\$rest" == \*\. \]\] \|\|/||/'
cut "one call at a time" 's/if length == 1 then \.\[0\] else error\("not one call"\) end/.[0]/'
cut "a tool name" 's/else error\("no tool name"\) end/else "none" end/'
cut "a newline at the end is dropped" 's/def text: .*?;\n/def text: tostring;\n/'
cut "a newline in the folder stays" 's/^hook_cwd=\$\{hook_cwd\/\/.*\n//m'
cut "the tool picks the field" 's/\(if \.tool_name == "Bash" .*? end\)/(\$i.file_path \/\/ \$i.path \/\/ \$i.command)/'
cut "deny without jq" 's/ \|\| \{ printf \x27%s\\n\x27 "\$1" >&2; exit 2; \}; exit 0; \}/; exit 0; }/'
cut "split in memory" 's/set -f; parts=\(\$1\); set \+f;/local x; parts=(); while IFS= read -r x; do parts+=("\$x"); done <<<"\$1";/'
cut "split takes a glob as it is" 's/set -f; parts=/parts=/'
cut "found: through a pipe" 's/say "\$3" \| \{ (\[ -z .*?)grep "\$1" "\$2"; \}/{ $1grep "\$1" "\$2" <<<"\$3"; }/'
cut "found: a grep that fails denies" 's/\*\.\[01\]\) hits/*) hits/'
cut "the sprint text comes through a pipe" 's/n=\$\(say "\$input" \| (jq -r \x27.*?\x27)\) \|\| deny/n=\$($1 <<<"\$input") || deny/'
cut "the worktree text comes through a pipe" 's/n=\$\(say "\$input" \| (jq -r "\$wt_norm.*?")\) \|\|/n=\$($1 <<<"\$input") ||/'
cut "an unread worktree text denies" 's/(implode"\)) \|\| cannot "read this command"/$1/'
cut "the cd comes through a pipe" 's/t=\$\(say "\$w" \| (sed .*?)\) \|\| cannot "read a cd in this command"/t=\$($1 <<<"\$w")/'
cut "an unread cd denies" 's/(targets=.*?) \|\| cannot .*/$1/'
cut "the words of a merge come through a pipe" 's/words=\$\(say "\$c" \| (gh_words .*?"\$q")\)/words=\$($1 <<<"\$c")/'
cut "an empty word of a merge stays" 's/print "=" w/print w/'
cut "a refused merge has a reason" 's/deny "\$\{why:-ai-guard: a gh.*?\}"/deny "\$why"/'
cut "the command without targets comes through a pipe" 's/c2=\$\(say "\$c" \| (sed .*?)\) \|\| cannot "read this command"/c2=\$($1 <<<"\$c")/'
cut "an unread command denies" 's/(c2=.*?) \|\| cannot "read this command"/$1/'
cut "the words before pr come through a pipe" 's/pre=\$\(say "\$ready" \| (sed .*?)\) \|\| cannot .*/pre=\$($1 <<<"\$ready")/'
cut "unread words before pr deny" 's/(pre=\$\(say .*?) \|\| cannot .*/$1/'
cut "no process per line" 's/\[\[ "\$seg" == \*compose\*config\* && "\$seg" =~ \$compose_re \]\]/say "\$seg" | grep -qE "\$compose_re"/'

run_one() {
  local d=$1 name red; name=$(cat "$d/name")
  if [ -s "$d/broken" ]; then echo "| $name | **NOT RUN: $(cat "$d/broken")** |"; return; fi
  AI_BIN="$d/bin" bash "$d/tests/ai-temp-file-cases.sh" > "$d/out" 2>&1
  red=$(grep '^FAIL' "$d/out" | grep -v '^FAIL  ai-guard reads through a temp file' | head -1 | sed 's/^FAIL *//' | cut -c1-110 | tr '|' '/')
  echo "| $name | ${red:-**NO CASE WENT RED**} |"
}
export -f run_one
echo "| removal | first case that goes red |"; echo "|---|---|"
ls -d "$work"/[0-9]* | xargs -P "$jobs" -I{} bash -c 'run_one "$1"' _ {} | tee "$work/rows"
if grep -q '\*\*' "$work/rows"; then exit 1; fi
