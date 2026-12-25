# The UI rules shared by ai-pr-evidence, ai-ticket-check, ai-assign and ai-dispatch. Source it.
# ai_evidence <ref> <project-prefix> <config-file>: the "evidence" block (UI paths, baselines): from <ref>'s config, else
# the checkout's. Prints nothing when neither has one; fails when the checkout's config cannot be read. Run it in the repo.
ai_evidence() {
  local c
  c=$(git show "$1:$2.ai-setup/config.json" 2>/dev/null | jq -c '.evidence // empty' 2>/dev/null) || c=""
  [ -n "$c" ] || c=$(jq -c '.evidence // empty' "$3") || return 1
  printf '%s' "$c"
}
# ai_scenes_gate <ticket> <config.json> <bin-dir>: for a ticket not yet started. Where the project says "uiScenes": true,
# 0 only when ai-ticket-check --scenes passes the ticket. Key missing or false: 0, nothing checked.
ai_scenes_gate() {
  local on
  on=$(jq -r 'if has("uiScenes") then (.uiScenes | if type == "boolean" then tostring else "invalid" end) else "false" end' "$2") \
    || { echo "ai-ticket-check: cannot read $2, so whether \"uiScenes\" is on is unknown" >&2; return 1; }
  case $on in
    false) return 0 ;;
    true) bash -p "$3/ai-ticket-check" --scenes "$1" >&2 ;;
    *) echo "ai-ticket-check: \"uiScenes\" in $2 must be true or false, without quotes" >&2; return 1 ;;
  esac
}
