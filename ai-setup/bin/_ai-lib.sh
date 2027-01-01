ai_has_tooling() { return 0; }; ai_tooling_changed() { return 0; }   # all a half-written copy leaves: an older gate then wants a tooling record and denies
{ # one block to the last line: a half-written copy (a pull in progress) is a syntax error and defines nothing
# Shared helpers for ai-setup scripts. Source it, then call: ai_locate "<dir>" || exit 0
# AI_TOOLING_RE: paths that are team tooling or docs, never product code (ai-fresh-base, ai-sync-tooling).
AI_TOOLING_RE='(\.md$|^ai-setup/|^\.claude/|/\.ai-setup/|^human-required/|^treehouse\.toml$|(^|/)\.gitignore$)'
# ai_pool_active <dir>: 0 when the main checkout of <dir>'s repo holds treehouse.toml, 1 when not, 2 when git fails.
ai_pool_active() {
  local common
  common=$(git -C "$1" rev-parse --path-format=absolute --git-common-dir 2>/dev/null) || return 2
  [ -f "${common%/.git}/treehouse.toml" ]
}
# ai_is_secret_name <basename>: a .env file name. The .env.example and .env.sample templates do not count.
ai_is_secret_name() {
  local n=$1
  while [[ "$n" =~ \.env\.(example|sample)($|[^A-Za-z0-9_.-]) ]]; do n=${n/"${BASH_REMATCH[0]}"/${BASH_REMATCH[2]}}; done
  [[ "$n" =~ (^|[^A-Za-z0-9_.-])\.env($|[^A-Za-z0-9_-]) ]]
}
# Sets: AI_ROOT (this checkout or worktree), AI_MAIN (main checkout), AI_PROJECT_REL (e.g. projects/hourglass, or "."),
#       AI_PROJECT_DIR (project in this checkout), AI_CONFIG, AI_TICKETS, AI_COMPLAINTS, AI_HUMAN (all shared, in main).
ai_locate() {
  local dir="${1:-$PWD}" common d rel
  AI_ROOT=$(git -C "$dir" rev-parse --show-toplevel 2>/dev/null) || return 1
  common=$(git -C "$dir" rev-parse --path-format=absolute --git-common-dir 2>/dev/null) || return 1
  AI_MAIN=$(dirname "$common")
  AI_PROJECT_REL=""
  # 1) nearest .ai-setup/ walking up from dir, inside this checkout
  d=$(cd "$dir" && pwd -P)
  local root_p; root_p=$(cd "$AI_ROOT" && pwd -P)
  while [ -n "$d" ] && [ "${d#"$root_p"}" != "$d" ]; do
    if [ -f "$d/.ai-setup/config.json" ]; then rel="${d#"$root_p"}"; AI_PROJECT_REL="${rel#/}"; break; fi
    [ "$d" = "$root_p" ] && break
    d=$(dirname "$d")
  done
  # 2) otherwise, the only project under projects/ (or AI_SETUP_PROJECT if set)
  if [ -z "$AI_PROJECT_REL" ] && [ ! -f "$AI_ROOT/.ai-setup/config.json" ]; then
    if [ -n "${AI_SETUP_PROJECT:-}" ] && [ -f "$AI_ROOT/$AI_SETUP_PROJECT/.ai-setup/config.json" ]; then
      AI_PROJECT_REL="$AI_SETUP_PROJECT"
    else
      local found; found=$(cd "$AI_ROOT" && ls -d projects/*/.ai-setup 2>/dev/null)
      [ "$(printf '%s\n' "$found" | grep -c .)" = 1 ] || return 1
      AI_PROJECT_REL="${found%/.ai-setup}"
    fi
  fi
  [ -n "$AI_PROJECT_REL" ] || AI_PROJECT_REL="."
  AI_PROJECT_DIR="$AI_ROOT/$AI_PROJECT_REL"
  AI_CONFIG="$AI_PROJECT_DIR/.ai-setup/config.json"
  [ -f "$AI_CONFIG" ] || return 1
  AI_TICKETS="$AI_MAIN/$AI_PROJECT_REL/.ai-setup/tickets"
  AI_COMPLAINTS="$AI_MAIN/$AI_PROJECT_REL/.ai-setup/complaints"
  AI_HUMAN="$AI_MAIN/human-required"
  mkdir -p "$AI_TICKETS" "$AI_COMPLAINTS"/{inbox,triaged,rejected} "$AI_HUMAN"/{open,done} 2>/dev/null
  return 0
}
# ai_review_verdict <ticket.md> -> the 40-character SHA that the newest reviewer line in its log approves. Every reviewer
# line counts, whatever it says, and only this form approves:
#   - <time> · reviewer[...] · REVIEW APPROVED @ <40-character SHA>, then nothing, or `.` `:` `;` ` (` or ` ·` and any text
# So a line that withdraws, quotes or misspells a verdict, or a later REVIEW CHANGES, prints itself and fails.
ai_review_verdict() {
  awk '
    /^## Log/ { log_part = 1 }
    log_part && /^[-*] / { split($0, part, "·"); if (tolower(part[1] part[2]) ~ /reviewer/) newest = $0 }
    END {
      if (newest ~ /^- [^·]*· reviewer[^·]* · REVIEW APPROVED @ [0-9a-f]+($|[.:;]( |$)| \(| ·)/) {
        match(newest, /REVIEW APPROVED @ [0-9a-f]+/); sha = substr(newest, RSTART + 18, RLENGTH - 18)
        if (length(sha) == 40) { print sha; exit 0 }
      }
      print "the newest reviewer line is not `REVIEW APPROVED @ <40-character SHA>`: " (newest == "" ? "none" : substr(newest, 1, 200)); exit 1
    }' "$1"
}
ai_cfg() { jq -r "$1 // empty" "$AI_CONFIG" 2>/dev/null; }

# git fetch that cannot hang the hook (which times out at 60 s): no prompts, a stalled-transfer limit and a hard cap of
# 6 s that the environment can lower but not raise.
bounded_fetch() {
  local p w secs=6
  [[ ${AI_GATE_FETCH_SECS:-} =~ ^[1-5]$ ]] && secs=$AI_GATE_FETCH_SECS
  GIT_TERMINAL_PROMPT=0 GIT_SSH_COMMAND="${GIT_SSH_COMMAND:-ssh} -o BatchMode=yes -o ConnectTimeout=4" \
    git -c http.lowSpeedLimit=1000 -c http.lowSpeedTime=4 fetch -q origin "$@" >/dev/null 2>&1 &
  p=$!
  { sleep "$secs"; kill "$p"; } >/dev/null 2>&1 &
  w=$!
  wait "$p"; local rc=$?
  kill "$w" >/dev/null 2>&1; wait "$w" >/dev/null 2>&1
  return $rc
}

# ai_tips <folder> -> one line, the prefix of the branches that the gates read in that folder's repository: "refs/heads/"
# in a project without a remote, else "origin/ <why it is not local; empty when a remote is listed>". Always exit 0. Gates
# call ai_read_tips.
# Local is a fact of the committed history, so that removing a remote never turns it on. All of these must hold:
#   a. git lists no remote;
#   b. nothing is under refs/remotes/;
#   c. the git folder is <main>/.git, no other repository is around <main> or around the folder, and no file cuts the history;
#   d. every version of every .ai-setup/config.json on any ref says "remote": "none" (ai-bootstrap writes it), and there is one.
# git and jq come from a fixed PATH with an empty environment: no variable and no option asks for the local answer.
ai_tips() (
  set +e; set -o pipefail; unset CDPATH
  fixed() { /usr/bin/env -i PATH=/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin HOME=/var/empty GIT_NO_REPLACE_OBJECTS=1 "$@" 2>/dev/null; }
  # The commit graph caches each commit's parents, so it is not asked.
  repo() { fixed git -c core.commitGraph=false -C "$here" "$@"; }
  no() { local why="$*"; printf 'origin/ %s\n' "${why//$'\n'/ }"; exit 0; }
  here=$(cd "$1" 2>/dev/null && pwd -P) || no "there is no folder $1"
  found=$(repo remote) || no "git cannot list the remotes of $here"
  [ -z "$found" ] || no
  found=$(repo for-each-ref --count=1 --format='%(refname)' refs/remotes) || no "git cannot list the refs"
  [ -z "$found" ] || no "no remote is listed, but $found is left of one"
  common=$(repo rev-parse --path-format=absolute --git-common-dir) && [ "${common##*/}" = .git ] && main=$(cd "${common%/.git}" && pwd -P) ||
    no "no remote is listed, but the git folder is not <checkout>/.git"
  for file in shallow info/grafts; do [ ! -e "$common/$file" ] || no "no remote is listed, but .git/$file cuts the history"; done
  for dir in "$here" "$main"; do
    own=""
    while :; do
      if [ -e "$dir/.git" ]; then
        [ -z "$own" ] || [ "$dir" = "$main" ] || no "no remote is listed, but this is inside another repository, $dir"
        own=1
      fi
      [ -n "$dir" ] || break
      dir=${dir%/*}
    done
  done
  # Both sides of every change, against each parent, at any path: a version counts wherever the project's folder was then.
  versions=$(repo rev-list --all | repo diff-tree --stdin -r --root -m --no-renames --no-relative --no-commit-id --raw --no-abbrev \
    -- ':(top,glob)**/.ai-setup/config.json' | fixed awk '{ for (i = 3; i <= 4; i++) if ($i !~ /^0+$/ && !seen[$i]++) print $i }') ||
    no "no remote is listed, but git cannot read the history"
  [ -n "$versions" ] || no "no remote is listed, but no .ai-setup/config.json is committed"
  while IFS= read -r blob; do
    repo cat-file blob "$blob" | fixed jq -es 'length == 1 and (.[0] | type == "object" and .remote == "none")' >/dev/null ||
      no "no remote is listed, but a version of config.json was committed without \"remote\": \"none\": git log --all --find-object=$blob"
  done <<<"$versions" || no "no remote is listed, but the list of config.json versions cannot be read back"   # no room for bash's temp file
  echo refs/heads/
)
# ai_read_tips <folder>: sets $tips to refs/heads/ or origin/, and $why to the reason for origin/, if there is one. Any other
# answer, an empty one too, is origin/. No here-string: when one fails, $tips would stay what the environment says.
ai_read_tips() {
  tips=$(ai_tips "$1") || tips=""; why=""
  [ "$tips" = refs/heads/ ] || { why=${tips#origin/ }; tips=origin/; }
}

# Risk (ai-risk, ai-assign, ai-sync-tooling). The list is the one on origin/dev as last fetched, or on the local dev of a
# project without a remote (ai_tips): never the checkout's, never the branch's own, never an older one on the PR's base.
# ai_base_config <folder inside .ai-setup> -> that project's config.json there.
ai_base_config() (
  unset GIT_DIR GIT_WORK_TREE GIT_COMMON_DIR
  rel=$(git -C "$1" rev-parse --show-prefix) || exit 1
  ai_read_tips "$1"; ref=refs/remotes/origin/dev
  [ "$tips" != refs/heads/ ] || ref=refs/heads/dev
  cfg=$(git -C "$1" show "$ref:${rel%.ai-setup/*}.ai-setup/config.json") || { [ -z "$why" ] || echo "($why)" >&2; exit 1; }
  if [ "$ref" != refs/heads/dev ] && printf '%s\n' "$cfg" | jq -e '.remote == "none"' >/dev/null 2>&1; then
    echo 'config.json there says "remote": "none", and this project has or had a remote: remove that key on dev' >&2; exit 1
  fi
  printf '%s\n' "$cfg"
)
# ai_risk_paths <folder inside .ai-setup> -> riskPaths, one entry per line; fails unless it is a list of non-empty strings
# with at least one.
ai_risk_paths() {
  local cfg
  cfg=$(ai_base_config "$1") || return 1
  jq -ers 'if length == 1 then .[0].riskPaths else error("config.json is not one JSON object") end
    | if type == "array" and length > 0 and all(.[]; type == "string" and length > 0) then .[]
      else error("riskPaths is not a non-empty list of paths") end' <<<"$cfg"
}
# ai_risk_hit <paths> <entries> -> "<path> matches <entry>" for the first match; fails when there is none. An entry is a
# prefix of the path or of what follows a "/" in it; "dir/" also matches "dir". The lists are split in memory: a
# here-string that cannot be written would read as "no match".
ai_risk_hit() (
  set -f; IFS=$'\n'
  for f in $1; do
    for p in $2; do
      [[ "/$f/" == */"$p"* ]] || continue
      printf '%s matches %s\n' "$f" "$p"; exit 0
    done
  done
  exit 1
)
# ai_touches <ticket.md> -> the `touches:` items, one per line. A bracket after a space is a note, so "src/app/(auth)" stays.
ai_touches() { sed -n 's/^touches:[[:space:]]*//p' "$1" | sed -E 's/[[:space:]]+\([^)]*\)//g' | tr -d '[]' | tr ', ' '\n\n' | sed '/^$/d'; }
# ai_plan_approved <ticket.md>: an approval log line that no later reviewer PLAN CHANGES line withdraws.
ai_plan_approved() {
  awk '/^- .*· *(reviewer|orchestrator)[^·]*· *PLAN APPROVED/{ok=1} /^- .*· *reviewer[^·]*· *PLAN CHANGES/{ok=0} END{exit !ok}' "$1"
}

# The tooling tests (tests/run-all.sh, required by ai-review-gate).
# ai_has_tooling <commit>: 1 only when this repository was read and neither the commit nor a base here has an ai-setup/
# folder. A failed read is 0, so it never skips the rule. rev-parse exits 1 for a ref that is not here.
ai_has_tooling() { local ref c t
  git rev-parse --git-dir >/dev/null 2>&1 || return 0
  for ref in "$1" HEAD origin/HEAD origin/dev origin/main; do
    c=$(git rev-parse -q --verify "$ref^{commit}" 2>/dev/null) || { [ $? -eq 1 ] && continue; return 0; }
    t=$(git ls-tree --full-tree "$c" ai-setup 2>/dev/null) && [ -z "$t" ] || return 0
  done
  return 1
}
# ai_tooling_changed <commit>: 1 only when its ai-setup/ is what it was where it left one of the bases. A merge base that
# another one contains does not count: a commit that reverts newer tooling looks unchanged against it.
ai_tooling_changed() { local ref mb bases=""
  for ref in origin/HEAD origin/dev origin/main; do
    mb=$(git merge-base "$ref" "$1" 2>/dev/null) ||
      { git rev-parse -q --verify "$ref^{commit}" >/dev/null 2>&1; [ $? -eq 1 ] && continue; return 0; }
    bases="$bases $mb"
  done
  [ -n "$bases" ] && bases=$(git merge-base --independent $bases 2>/dev/null) || return 0
  for mb in $bases; do git diff-tree --quiet "$mb" "$1" -- ':(top)ai-setup' 2>/dev/null && return 1; done
  return 0
}
# ai_tooling_record <sha>: the record's path, always in the main checkout, whatever the environment says.
ai_tooling_record() (
  unset AI_SETUP_PROJECT GIT_DIR GIT_COMMON_DIR GIT_WORK_TREE
  ai_locate "$PWD" && echo "$AI_MAIN/$AI_PROJECT_REL/.ai-setup/runs/tooling-sha/$1.json"
)
# ai_deadline <seconds> <command...>: prints its output; 137 when cut off. It always kills the whole process group, after
# a normal end too, because a surviving child would keep a caller's $( ) open. A caller's trap kills AI_DEADLINE_GROUPS.
ai_deadline() { local s=$1 f rc p w; shift
  f=$(mktemp) || return 125
  set -m
  "$@" >"$f" 2>&1 </dev/null & p=$!
  { sleep "$s"; kill -KILL -- "-$p"; } >/dev/null 2>&1 & w=$!
  set +m
  AI_DEADLINE_GROUPS="$p $w"
  wait "$p" 2>/dev/null; rc=$?
  kill -KILL -- "-$w" "-$p" 2>/dev/null; wait "$w" 2>/dev/null
  AI_DEADLINE_GROUPS=""
  cat "$f"; rm -f "$f"; return $rc
}

# Who is building (ai-assign's maxBuilders). Every input is an argument, never an environment variable.
ai_ticket_file() { find "$1" -maxdepth 1 -iname "$2-*.md" 2>/dev/null | head -1; }
ai_ticket_id() { local n="${1##*/}"; [[ $n =~ ^([A-Za-z]+-[0-9]+[a-z]?)[-.] ]] && echo "${BASH_REMATCH[1]}" || echo "${n%.md}"; }
ai_ticket_field() { [ -z "$1" ] || sed -n "s/^$2: *//p" "$1" | head -1; }
# ai_ticket_of <tickets dir> <ID> -> the ID of the ticket that answers for it. With a letter after the number (CLK-305b) that
# is its own ticket when there is a file for it, else a second branch of CLK-305, else it stays as it is, with no ticket.
ai_ticket_of() {
  local base has=(find "$1" -maxdepth 1 -name)
  [[ $2 =~ ^(.*-[0-9]+)[A-Za-z][A-Za-z0-9]*$ ]] || { echo "$2"; return 0; }
  base=${BASH_REMATCH[1]}
  if [ -z "$("${has[@]}" "$2-*.md" -o -name "$2.md")" ] && [ -n "$("${has[@]}" "$base-*.md" -o -name "$base.md")" ]; then echo "$base"; else echo "$2"; fi
}
# ai_leased_ids <treehouse status JSON> -> "<ID>\t<holder>\t<slot path>" per builder lease; fails on anything but a JSON
# array. The ID comes from the branch, else from the holder's name, else it is the holder, so no lease is lost.
ai_leased_ids() {
  printf '%s' "$1" | jq -rs '
    if length != 1 or (.[0] | type) != "array" then error("not a lease list") else .[0][] end
    | select(.status == "leased" and (.lease_id // "") != "" and ((.lease_holder // "") | startswith("builder")))
    | .lease_holder as $h
    | ([(.branch // "") | match("[A-Za-z]+-[0-9]+[a-z]?(?=-|$)").string]
       + [$h | capture("^builder-(?<p>[A-Za-z]+)-?(?<n>[0-9]+)") | "\(.p | ascii_upcase)-\(.n)"]
       + [$h]) as $ids
    | [$ids[0], $h, .path] | @tsv'
}
# ai_busy <tickets dir> <ai_leased_ids lines> <ID to skip> -> the ticket IDs that count. A lease counts unless its ticket
# is testing, verified or done. Without one, an in-progress ticket counts for 30 minutes after its assignment; the older
# ones are named on stderr.
ai_busy() {
  local dir="$1" leased cutoff id f at idle=""
  leased=$(printf '%s\n' "$2" | cut -f1)
  cutoff=$(jq -rn 'now - 1800 | strftime("%Y-%m-%d %H:%M")') || return 1
  {
    while IFS= read -r id; do
      [ -n "$id" ] || continue
      case "$(ai_ticket_field "$(ai_ticket_file "$dir" "$id")" status)" in
        testing|verified|'done') ;;
        *) printf '%s\n' "$id" ;;
      esac
    done <<<"$leased"
    for f in "$dir"/*.md; do
      [ "$(ai_ticket_field "$f" status)" = in-progress ] || continue
      id=$(ai_ticket_id "$f")
      ! grep -qixF -- "$id" <<<"$leased" || continue
      # The time is UTC: <date>T<time>Z, or <date> <time> in a line written before CLK-453.
      at=$(sed -n 's/^- \([0-9-]\{10\}\)[ T]\([0-9:]\{5\}\)Z\{0,1\} · .*→ in-progress\. Assigned to.*/\1 \2/p' "$f" | tail -1)
      if [[ $at > $cutoff ]]; then printf '%s\n' "$id"; else idle="$idle $id"; fi
    done
    [ -z "$idle" ] || echo "ai-assign: not counted, in-progress with no builder lease and assigned over 30 minutes ago:$idle" >&2
  } | awk -v skip="$3" 'tolower($0) != tolower(skip) && !seen[tolower($0)]++'
}
# ai_idle <slot path> -> time since the newer of the slot's last HEAD reflog entry and index write, else "unknown".
ai_idle() {
  local git_dir t at=0 age
  [ -n "$1" ] && [ -e "$1/.git" ] && git_dir=$(git -C "$1" rev-parse --absolute-git-dir 2>/dev/null) || { echo unknown; return 0; }
  for t in "$(tail -1 "$git_dir/logs/HEAD" 2>/dev/null | awk -F'\t' '{ n = split($1, w, " "); print w[n-1] }')" \
           "$(stat -c %Y "$git_dir/index" 2>/dev/null || stat -f %m "$git_dir/index" 2>/dev/null)"; do
    if [[ $t =~ ^[0-9]+$ ]] && (( t > at )); then at=$t; fi
  done
  (( at > 0 )) || { echo unknown; return 0; }
  age=$(( $(date +%s) - at ))
  printf '%dh%02dm\n' $(( age / 3600 )) $(( age % 3600 / 60 ))
}
# ai_builders <tickets dir> <ai_leased_ids lines> <counted IDs> -> one line per counted builder: ID, holder, status, idle.
ai_builders() {
  local dir="$1" id f status rows holder path
  while IFS= read -r id; do
    [ -n "$id" ] || continue
    f=$(ai_ticket_file "$dir" "$id"); status=$(ai_ticket_field "$f" status)
    rows=$(awk -F'\t' -v id="$id" 'tolower($1) == tolower(id)' <<<"$2")
    if [ -z "$rows" ]; then
      echo "  $id  $(ai_ticket_field "$f" assignee)  ${status:-no ticket}  idle unknown"
      continue
    fi
    while IFS=$'\t' read -r _ holder path; do
      echo "  $id  $holder  ${status:-no ticket}  idle $(ai_idle "$path")"
    done <<<"$rows"
  done <<<"$3"
}
}
