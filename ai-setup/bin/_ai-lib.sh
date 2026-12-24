# Shared helpers for ai-setup scripts. Source it, then call: ai_locate "<dir>" || exit 0
# AI_TOOLING_RE: paths that are team tooling or docs, never product code (ai-fresh-base, ai-sync-tooling).
AI_TOOLING_RE='(\.md$|^ai-setup/|^\.claude/|/\.ai-setup/|^human-required/|^treehouse\.toml$|(^|/)\.gitignore$)'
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
ai_cfg() { jq -r "$1 // empty" "$AI_CONFIG" 2>/dev/null; }
# ai_plan_approved <ticket file>: a log line `- <date> · <reviewer|orchestrator…> · PLAN APPROVED…` that no later
# reviewer `PLAN CHANGES` line supersedes. Prose that merely mentions the phrase doesn't count.
ai_plan_approved() { awk '/^- .*· *(reviewer|orchestrator)[^·]*· *PLAN APPROVED/{ok=1} /^- .*· *reviewer[^·]*· *PLAN CHANGES/{ok=0} END{exit !ok}' "$1"; }
