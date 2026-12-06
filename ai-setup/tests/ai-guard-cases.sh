#!/usr/bin/env bash
# Expected: write cases allow, read/print cases deny.
g=${1:-$(cd "$(dirname "$0")/.." && pwd)/bin/ai-guard}
t() { jq -n --arg c "$1" '{tool_name:"Bash",tool_input:{command:$c}}' | "$g" | jq -r '.hookSpecificOutput.permissionDecision // "allow"' 2>/dev/null; }
r() { jq -n --arg p "$1" '{tool_name:"Read",tool_input:{file_path:$p}}' | "$g" | jq -r '.hookSpecificOutput.permissionDecision // "allow"' 2>/dev/null; }
E=".env"
while IFS='|' read -r want cmd; do
  got=$(t "${cmd//ENV/$E}"); mark=ok; [ "$got" = "${want:-allow}" ] || [ "$want" = allow -a -z "$got" ] || mark=FAIL
  [ -z "$got" ] && got=allow; [ "$got" = "$want" ] && mark=ok || mark=FAIL
  printf '%-5s %-6s %s\n' "$mark" "$got" "${cmd//ENV/$E}"
done <<'EOF'
allow|cat > ENV.zzprobe <<X
allow|echo X=1 >> ENV.dev
allow|cp ENV.example ENV.dev
allow|set -a; . ./ENV.dev; set +a; pnpm run pipeline ci
deny|cat ENV.dev
deny|cat ENV.dev > /tmp/x
deny|grep KEY ENV.jira
deny|head -3 projects/x/ENV.production
allow|rm ENV.dev; git log | tail -3
allow|for f in ENV.a ENV.b; do [ -L "$f" ] && rm "$f"; done && git status | head
deny|cd x && cat ENV.dev
deny|ls; cat ENV.dev | tail -1
deny|grep KEY < ENV.dev
deny|docker compose -f infra/docker-compose.yml config
deny|cd infra && docker compose -p x config --services
deny|docker-compose config
allow|docker compose -f infra/docker-compose.yml ps
allow|docker compose --config-dir x ps
allow|git config user.name
EOF
printf '%-5s %-6s %s\n' "$([ "$(r /x/$E.dev)" = deny ] && echo ok || echo FAIL)" "read" "$E.dev"
printf '%-5s %-6s %s\n' "$([ -z "$(r /x/$E.example)" ] && echo ok || echo FAIL)" "read" "$E.example"
