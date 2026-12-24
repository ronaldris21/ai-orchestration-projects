#!/usr/bin/env bash
# ai-guard-parity-cases.sh [ai-guard]: what the guard at $base refuses, this one refuses too. No difference is allowed.
# Each shape also has a fixed number of refusals by the old guard, so a broken old copy can't make this pass.
# Commands are only text on the hook's stdin; none of them runs.
set -u
here=$(cd "$(dirname "$0")" && pwd)
if [ "${1:-}" = --run ]; then # --run <old guard> <new guard> <n>...: writes <n>.old and <n>.new
  old=$2 new=$3; shift 3
  for n in "$@"; do
    "$old" < "$n.json" > "$n.old" 2>/dev/null
    "$new" < "$n.json" > "$n.new" 2>/dev/null
  done
  exit 0
fi
new=${1:-$here/../bin/ai-guard}
new=$(cd "$(dirname "$new")" && pwd)/${new##*/}
base=463c4cd126f589dd0928210139fdf33b3e1fe28e
d=$(mktemp -d) || exit 1; trap 'rm -rf "${d:?}"' EXIT
mkdir "$d/old" "$d/bin" "$d/repo"
for f in ai-guard _ai-lib.sh ai-review-gate; do
  git -C "$here" show "$base:ai-setup/bin/$f" > "$d/old/$f" || { echo "FAIL  cannot read ai-setup/bin/$f at $base"; exit 1; }
done
chmod +x "$d/old/ai-guard" "$d/old/ai-review-gate"
printf '#!/bin/sh\nexit 1\n' > "$d/bin/gh"; chmod +x "$d/bin/gh"
git init -q "$d/repo"; : > "$d/repo/treehouse.toml"
cd "$d" || exit 1

# The commands: every reader the old rule knows, each with two of the four names, then the other rules.
E=.env names=("$E" "$E.dev" "projects/x/$E.production" "\"\$D/$E.local\"") items=() i=0
for r in cat 'head -3' tail less more bat 'grep KEY' 'rg KEY' 'awk 1' 'sed -n 1p' 'cut -c1-9' sort strings xxd od base64 'diff a' scp \
  'curl -T' nl open code; do
  items+=("$r ${names[i % 4]}" "$r ${names[(i + 1) % 4]}"); i=$((i + 1))
done
while IFS= read -r c; do items+=("$c"); done <<'X'
docker compose -f infra/x.yml config
docker-compose config --services
NODE_OPTIONS= pnpm test
export NODE_OPTIONS=--x
unset NODE_OPTIONS
env -u NODE_OPTIONS npx vitest
env -i pnpm test
pnpm --node-options=--x test
exec -a foo bash
touch ~/.local/state/ai-setup/load-gate/disabled
git worktree add ../x
gh pr ready 5
gh pr merge 5 --merge
gh pr edit --title x
X
# <old refusals out of ${#items[@]}> <shape>, where C is the command and N a line break.
shapes='58 C
58 ls; C && true
58 C | tail -1
58 cd /tmp && C
58 C > out.txt 2>&1
11 bash -c "C"
4 echo "C" | sh
58 cat > x.sh <<XNCNXNbash x.sh
58 cat <<X | shNCNX
58 git commit -m "docs:NCN"'
: > all
while read -r _ shape; do
  for c in "${items[@]}"; do s=${shape//N/$'\n'}; printf '%s\0' "${s%%C*}$c${s#*C}" >> all; done
done <<<"$shapes"
jq -cRs --arg d "$d/repo" 'split("\u0000")[:-1][] | {tool_name:"Bash",cwd:$d,tool_input:{command:.}}' < all |
  { n=0; while IFS= read -r j; do printf '%s\n' "$j" > "$n.json"; n=$((n + 1)); done; echo "$n" > count; }
total=$(cat count)
seq 0 $((total - 1)) | env -u CLAUDE_PROJECT_DIR -u AI_SETUP_TICKETS PATH="$d/bin:$PATH" xargs -P 6 -n 20 bash "$here/${0##*/}" --run "$d/old/ai-guard" "$new"

refused() { grep -qE '"permissionDecision": ?"deny"' "$1"; }
n=0 fail=0
while read -r want shape; do
  got=0 lost=0 broken=0
  for c in "${items[@]}"; do
    if refused "$n.old"; then
      got=$((got + 1))
      refused "$n.new" || { lost=$((lost + 1)); echo "FAIL  allowed now, refused at ${base:0:7}: $(jq -c .tool_input.command "$n.json")"; }
    fi
    ! grep -q 'could not check' "$n.new" || broken=$((broken + 1))
    n=$((n + 1))
  done
  if [ "$got" = "$want" ] && [ "$lost" = 0 ] && [ "$broken" = 0 ]; then m=ok; else m=FAIL; fail=1; fi
  printf '%-5s %s of %s refused before (expected %s), %s allowed now, %s not judged: %s\n' "$m" "$got" "${#items[@]}" "$want" "$lost" "$broken" "$shape"
done <<<"$shapes"
[ "$n" = "$total" ] || { echo "FAIL  $total commands built, $n judged"; fail=1; }
exit $fail
