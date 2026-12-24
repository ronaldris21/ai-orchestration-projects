#!/usr/bin/env bash
# What someone installing the plugin relies on: the manifest's fields, the marketplaces the settings template
# registers, and a README that names every hook. ai-manifest-cases.sh [plugin dir]
p=${1:-$(cd "$(dirname "$0")/.." && pwd)}
fail=0
check() { local label=$1; shift
  if "$@" >/dev/null 2>&1; then echo "ok    $label"; else echo "FAIL  $label"; fail=1; fi; }
m=$p/.claude-plugin/plugin.json
check "plugin.json has author.name, homepage, repository" jq -e '.author.name and .homepage and .repository' "$m"
check "plugin.json declares no dependencies" jq -e 'has("dependencies") | not' "$m"
check "settings template registers every enabled plugin's marketplace" jq -e \
  '[.enabledPlugins | keys[] | split("@")[1]] - (.extraKnownMarketplaces | keys) == []' "$p/templates/claude-settings.json"
for script in $(jq -r '.hooks[][].hooks[].command' "$p/hooks/hooks.json" | grep -oE 'bin/[a-z-]+' | sort -u); do
  check "README names the hook script $script" grep -qF "\`$script\`" "$p/README.md"
done
exit $fail
