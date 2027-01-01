#!/usr/bin/env bash
# ai-pr-evidence against a throwaway repo, a fake CI record and a fake `gh` (never the real one).
set -uo pipefail
s=${1:-$(cd "$(dirname "$0")/.." && pwd)/bin/ai-pr-evidence}
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
repo=$tmp/repo p=projects/app
mkdir -p "$tmp/bin" "$tmp/prs"
cat > "$tmp/bin/gh" <<'EOF'
#!/usr/bin/env bash
# The real gh writes hints to stderr, also on success.
echo "hint: if you need to wait for this pull request, run gh event listen" >&2
case "$*" in *' --repo '*|*' -R '*) exit 1 ;; esac
[ ! -f "$FAKE_PRS/empty" ] || exit 0
[ ! -f "$FAKE_PRS/garbage" ] || { echo "not json"; exit 0; }
n=$3
[ -f "$FAKE_PRS/$n.branch" ] || { echo "no pull requests found" >&2; exit 1; }
b=$(cat "$FAKE_PRS/$n.branch")
case "$1 $2" in
  "pr view")
    jq -n --arg b "$b" --arg h "$(git rev-parse "refs/heads/$b")" --arg bo "$(git rev-parse refs/remotes/origin/dev)" \
      --arg u "https://github.com/acme/app/pull/$n" --rawfile body "$FAKE_PRS/$n.body" --arg st "$(cat "$FAKE_PRS/$n.state" 2>/dev/null || echo OPEN)" \
      '{url:$u,state:$st,headRefName:$b,headRefOid:$h,baseRefName:"dev",baseRefOid:$bo,body:$body}'
    [ ! -f "$FAKE_PRS/$n.then" ] || mv "$FAKE_PRS/$n.then" "$FAKE_PRS/$n.body" ;;
  "pr edit")
    [ "$4 $5" = "--body-file -" ] || exit 1
    [ ! -f "$FAKE_PRS/noedit" ] || { echo "HTTP 502" >&2; exit 1; }
    cat > "$FAKE_PRS/$n.body"; echo "$n" >> "$FAKE_PRS/edits"; echo "https://github.com/acme/app/pull/$n" ;;
esac
EOF
chmod +x "$tmp/bin/gh"
export PATH="$tmp/bin:$PATH" FAKE_PRS="$tmp/prs"
unset AI_SETUP_CI_RECORDS AI_SETUP_PROJECT

fail=0
ok() { printf 'ok    %s\n' "$1"; }
no() { printf 'FAIL  %s\n' "$1"; [ -z "${2:-}" ] || printf '%s\n' "$2" | sed 's/^/        /'; fail=1; }
has() { case "$2" in *"$3"*) ok "$1" ;; *) no "$1" "missing: $3
got: $2" ;; esac; }
hasnt() { case "$2" in *"$3"*) no "$1" "unexpected: $3" ;; *) ok "$1" ;; esac; }
eq() { if [ "$2" = "$3" ]; then ok "$1"; else no "$1" "want: $3
got:  $2"; fi; }

G() { git -C "$repo" "$@"; }
file() { mkdir -p "$(dirname "$repo/$p/$1")"; printf '%s\n' "$2" > "$repo/$p/$1"; }
B=tests/e2e/visual/__screenshots__
EVIDENCE='{"ui":["src/app/","src/components/"],"baselines":"tests/e2e/visual/__screenshots__","interaction":"\\bon[A-Z]\\w*=|\\buse(State|Reducer)\\b|\\brouter\\.(push|replace)\\b|\\banimate-","record":"pnpm evidence"}'

git init -q --bare "$tmp/origin.git"
git init -q -b dev "$repo"; G config user.email t@t; G config user.name t; G remote add origin "$tmp/origin.git"
file .ai-setup/config.json "{\"evidence\":$EVIDENCE}"
printf '**/.ai-setup/runs/\n**/.ai-setup/.state/\n**/.ai-setup/tickets/\n**/.ai-setup/complaints/\nhuman-required/\n' > "$repo/.gitignore"
file src/components/bar.tsx 'export const Bar = () => <div>bar</div>;'
file src/server/a.ts 'export const a = 1;'
file "$B/home-light.png" one; file "$B/home-dark.png" one; file "$B/gone.png" one
G add -A; G commit -qm base; G push -q origin dev; G fetch -q origin

# pr <n> <branch> <body>: commit what `file` wrote on a new branch from dev.
start() { G switch -q -c "$1" dev; }
pr() { G add -A; G commit -qm "$2"; G push -q origin "$2"; echo "$2" > "$tmp/prs/$1.branch"; printf '%s' "$3" > "$tmp/prs/$1.body"; G switch -q dev; }
head_of() { G rev-parse "refs/heads/$1"; }
# record <sha> [ok] [clean]
record() { mkdir -p "$repo/$p/.ai-setup/runs/ci-sha"
  jq -n --arg s "$1" --argjson ok "${2:-true}" --argjson clean "${3:-true}" \
    '{sha:$s,endSha:$s,ok:$ok,clean:$clean,stages:[{name:"typecheck",ok:true,seconds:38.4},{name:"test:e2e",ok:$ok,seconds:164}]}' \
    > "$repo/$p/.ai-setup/runs/ci-sha/$1.json"; }
run() { out=$(cd "$repo" && "$s" "$@" 2>"$tmp/stderr"); rc=$?; err=$(cat "$tmp/stderr"); }
body() { cat "$tmp/prs/$1.body"; }
edits() { grep -c . "$tmp/prs/edits" 2>/dev/null || true; }
reset_edits() { : > "$tmp/prs/edits"; }
MB=$(head_of dev)
url() { echo "https://github.com/acme/app/blob/$1/$p/$B/$2?raw=true"; }

# --- stills: changed, new, removed and more than 6 rows
start t/T-1-stills
file "$B/home-light.png" two; file "$B/home-dark.png" two; rm "$repo/$p/$B/gone.png"
file "$B/new screen.png" new; for i in 1 2 3 4; do file "$B/z$i.png" new; done
file src/components/bar.tsx 'export const Bar = () => <div>new bar</div>;'
pr 1 t/T-1-stills $'**Ticket:** T-1\n\n**Risks**\nnone\n'
h1=$(head_of t/T-1-stills); record "$h1"
reset_edits; run 1; eq "stills: exit 0" "$rc" 0
b=$(body 1)
has "stills: block added with sha and kind" "$b" "<!-- ai-pr-evidence:start sha=$h1 kind=stills -->"
has "stills: end marker" "$b" "<!-- ai-pr-evidence:end -->"
has "text before the block is kept" "$b" $'**Ticket:** T-1\n\n**Risks**\nnone\n'
has "CI line per stage" "$b" "- typecheck: ok, 38.4 s"
has "CI line for the second stage" "$b" "- test:e2e: ok, 164 s"
has "CI names the sha" "$b" "\`$h1\`"
has "before pinned to the merge base, after to the head" "$b" "| \`home-light\` | ![before]($(url "$MB" home-light.png)) | ![after]($(url "$h1" home-light.png)) |"
has "new baseline is after-only, path URL-encoded" "$b" "| \`new screen\` | new | ![after]($(url "$h1" new%20screen.png)) |"
has "removed baseline is before-only" "$b" "| \`gone\` | ![before]($(url "$MB" gone.png)) | removed |"
has "rows past 6 are folded" "$b" "<details><summary>2 more</summary>"
eq "8 rows in all" "$(grep -c '^| `' <<<"$b")" 8
eq "6 rows before the fold" "$(sed '/<details>/,$d' <<<"$b" | grep -c '^| `')" 6

reset_edits; before=$(body 1); run 1
eq "second run: exit 0" "$rc" 0
eq "second run: body unchanged" "$(body 1)" "$before"
eq "second run: no edit" "$(edits)" 0

reset_edits; run --check 1; eq "check: passes on the head it was written for" "$rc" 0
eq "check: never edits" "$(edits)" 0

# --- behaviour: handler added, no baseline changed
start t/T-2-behaviour
file src/components/bar.tsx 'export const Bar = () => <button onClick={go}>bar</button>;'
file tests/e2e/bar.spec.ts 'test("bar", () => {});'
pr 2 t/T-2-behaviour $'intro\r\n\r\n<!-- ai-pr-evidence:start -->\r\n<!-- ai-pr-evidence:end -->\r\n\r\nMention of `<!-- ai-pr-evidence:start -->` in prose.\r\ntail'
h2=$(head_of t/T-2-behaviour); record "$h2"
reset_edits; run 2; eq "behaviour: exit 0" "$rc" 0
b=$(body 2)
has "behaviour: kind" "$b" "sha=$h2 kind=behaviour -->"
has "behaviour: says so" "$b" "Behaviour changed, no baseline changed"
has "behaviour: names the changed e2e spec" "$b" '`tests/e2e/bar.spec.ts`'
has "placeholder replaced, CRLF text kept" "$b" $'intro\r\n\r\n<!-- ai-pr-evidence:start sha='
has "text after the block is kept byte for byte" "$b" $'\r\n\r\nMention of `<!-- ai-pr-evidence:start -->` in prose.\r\ntail'
eq "one end marker" "$(grep -c '^<!-- ai-pr-evidence:end -->' <<<"$b")" 1
has "behaviour: suggests a recording" "$out" "ai-evidence-gif T-2"
has "behaviour: names the record command" "$out" "pnpm evidence"
hasnt "no GIF line without a GIF" "$b" "Recording"
hasnt "suggestion stays out of the body" "$b" "ai-evidence-gif"

# GIF present: only its file name
gifs=$repo/$p/.ai-setup/.state/evidence; mkdir -p "$gifs"
: > "$gifs/T-2-${h2:0:12}.gif"; : > "$gifs/T-2-000000000000.gif"
run 2; b=$(body 2)
has "GIF present: named" "$b" "Recording (local, not uploaded): \`T-2-${h2:0:12}.gif\`"
hasnt "GIF present: no folder path" "$b" ".state"
hasnt "GIF present: no suggestion" "$out" "ai-evidence-gif"
rm "$gifs/T-2-${h2:0:12}.gif"
run --check 2; eq "check ignores a missing GIF" "$rc" 0

# --- equal and none
start t/T-3-equal; file src/components/bar.tsx 'export const Bar = () => <div className="p-2">bar</div>;'
pr 3 t/T-3-equal ""; h3=$(head_of t/T-3-equal); record "$h3"
run 3; b=$(body 3)
has "equal: kind, on an empty body" "$b" "sha=$h3 kind=equal -->"
has "equal: says 0 pixels differ" "$b" "0 pixels differ"
hasnt "equal: no suggestion" "$out" "ai-evidence-gif"

start t/T-4-server; file src/server/a.ts 'export const a = () => router.push("/");'; file src/components/bar.test.tsx '<b onClick={x} />'
pr 4 t/T-4-server "x"; record "$(head_of t/T-4-server)"
run 4; has "none: no UI path changed (tests under it do not count)" "$(body 4)" "kind=none -->"

# --- no, red or dirty record: nothing written
start t/T-5-record; file src/server/a.ts 'export const a = 5;'
pr 5 t/T-5-record "keep me"; h5=$(head_of t/T-5-record)
for c in none red dirty; do
  case $c in red) record "$h5" false ;; dirty) record "$h5" true false ;; esac
  reset_edits; run 5
  eq "$c record: exit 1" "$rc" 1
  eq "$c record: body unchanged" "$(body 5)" "keep me"
  eq "$c record: no edit" "$(edits)" 0
done

record "$h5"; jq '.stages = ["not a stage"]' "$repo/$p/.ai-setup/runs/ci-sha/$h5.json" > "$tmp/rec" && mv "$tmp/rec" "$repo/$p/.ai-setup/runs/ci-sha/$h5.json"
reset_edits; run 5
eq "a block that cannot be built: exit 1" "$rc" 1
eq "a block that cannot be built: no edit" "$(edits)" 0

# --- stale sha, base merged in, re-changed baseline, wrong kind
G switch -q t/T-1-stills; file src/components/bar.tsx 'export const Bar = () => <div>newer bar</div>;'; G commit -qam more; G switch -q dev
run --check 1; eq "check: a new patch is stale" "$rc" 1
h1b=$(head_of t/T-1-stills); record "$h1b"; run 1
has "new head: the block is replaced" "$(body 1)" "sha=$h1b kind=stills"
eq "new head: still one block" "$(grep -c '^<!-- ai-pr-evidence:start' <<<"$(body 1)")" 1

file src/server/other.ts 'export const o = 1;'; file "$B/elsewhere.png" base; G add -A; G commit -qm moved; G push -q origin dev; G fetch -q origin
G switch -q t/T-1-stills; G merge -q --no-edit dev; G switch -q dev
run --check 1; eq "check: a base merge keeps the block (same patch)" "$rc" 0
G switch -q t/T-1-stills; file "$B/home-light.png" three; G commit -qam rebaseline; G switch -q dev
run --check 1; eq "check: a re-changed baseline is stale" "$rc" 1

sed -i.bak 's/kind=behaviour/kind=equal/' "$tmp/prs/2.body"
run --check 2; eq "check: a kind that does not match the diff" "$rc" 1
printf 'no block here' > "$tmp/prs/2.body"
run --check 2; eq "check: no block" "$rc" 1

printf '<!-- ai-pr-evidence:start -->\n<!-- ai-pr-evidence:start -->\n<!-- ai-pr-evidence:end -->\n' > "$tmp/prs/3.body"
reset_edits; run 3; eq "two start markers: exit 1" "$rc" 1; eq "two start markers: no edit" "$(edits)" 0

# --- dry run, merged PR, bad replies
printf 'x' > "$tmp/prs/2.body"; reset_edits; run --dry-run 2
has "dry run prints the block" "$out" "kind=behaviour"
eq "dry run: no edit" "$(edits)" 0; eq "dry run: body unchanged" "$(body 2)" x
G merge -q --no-ff --no-edit t/T-2-behaviour; G push -q origin dev; G fetch -q origin
echo MERGED > "$tmp/prs/2.state"
# A merged PR: gh reports the base as it was before the merge.
sed -i.bak "s|git rev-parse refs/remotes/origin/dev|cat \"\$FAKE_PRS/\$n.base\" 2>/dev/null \|\| git rev-parse refs/remotes/origin/dev|" "$tmp/bin/gh"
G rev-parse dev^1 > "$tmp/prs/2.base"
run --dry-run 2; has "merged PR: diffed against the base it merged into" "$out" "kind=behaviour"
for c in empty garbage; do
  : > "$tmp/prs/$c"; reset_edits; run 4; eq "$c gh reply: exit 1" "$rc" 1; eq "$c gh reply: no edit" "$(edits)" 0
  run --check 4; eq "$c gh reply: check exit 1" "$rc" 1; rm "$tmp/prs/$c"
done
run "4;true"; eq "a PR selector that is not a number is refused" "$rc" 1

# --- damaged markers: refused, nothing written
S='<!-- ai-pr-evidence:start -->' E='<!-- ai-pr-evidence:end -->'
start t/T-6-markers; file src/components/bar.tsx 'export const Bar = () => <div className="p-6">bar</div>;'
pr 6 t/T-6-markers x; h6=$(head_of t/T-6-markers); record "$h6"
# refused <label> <body>
refused() { printf '%s' "$2" > "$tmp/prs/6.body"; reset_edits; run 6
  eq "$1: exit 1" "$rc" 1; eq "$1: no edit" "$(edits)" 0; eq "$1: body unchanged" "$(body 6; echo .)" "$2."; }
refused "start marker only" $'a\n'"$S"$'\nb\n'
refused "end marker only" $'a\n'"$E"$'\nb\n'
refused "end before start" "$E"$'\nkeep\n'"$S"$'\n'

others() { for f in "$tmp"/prs/*.body; do [ "$f" = "$tmp/prs/6.body" ] || cksum "$f"; done; }
printf x > "$tmp/prs/6.body"; was=$(others); run 6
eq "other PRs' bodies are left alone" "$(others)" "$was"

# GitHub may hand the body back with CRLF line ends
sed -i.bak $'s/$/\r/' "$tmp/prs/6.body"; reset_edits; run 6
eq "CRLF second run: exit 0" "$rc" 0
eq "CRLF second run: no edit" "$(edits)" 0

printf x > "$tmp/prs/6.body"; : > "$tmp/prs/noedit"; run 6; rm "$tmp/prs/noedit"
eq "a failed gh pr edit: exit 1" "$rc" 1
has "a failed gh pr edit: says why" "$err" "HTTP 502"
hasnt "a failed gh pr edit: no success message" "$out" "updated"

printf x > "$tmp/prs/6.body"; printf 'edited by hand' > "$tmp/prs/6.then"; reset_edits; run 6
eq "body edited while the script ran: exit 1" "$rc" 1
eq "body edited while the script ran: no edit" "$(edits)" 0
eq "body edited while the script ran: that edit survives" "$(body 6)" "edited by hand"

# --- a record that is for another commit
rec=$repo/$p/.ai-setup/runs/ci-sha/$h6.json
for field in sha endSha; do
  record "$h6"; jq --arg f $field '.[$f] = "0000000000000000000000000000000000000000"' "$rec" > "$tmp/rec" && mv "$tmp/rec" "$rec"
  printf x > "$tmp/prs/6.body"; reset_edits; run 6
  eq "record with another $field: exit 1" "$rc" 1; eq "record with another $field: no edit" "$(edits)" 0
done
record "$h6"

# --- markers inside a code fence are text, not the block
fenced=$'how it looks:\n```md\n'"$S"$'\nmy own line\n'"$E"$'\n```\ntail'
printf '%s' "$fenced" > "$tmp/prs/6.body"; run 6; b=$(body 6)
eq "fenced markers only: exit 0" "$rc" 0
has "fenced markers only: the fenced text is kept" "$b" "$fenced"
has "fenced markers only: the block is appended" "$b" "sha=$h6 kind=equal"
reset_edits; run 6; eq "fenced example plus a block: second run, no edit" "$(edits)" 0
run --check 6; eq "fenced example plus a block: check passes" "$rc" 0
printf '%s' "$fenced" > "$tmp/prs/6.body"; run --check 6; eq "fenced markers are not a block to check" "$rc" 1
printf '%s' $'```pnpm test``` passes\ntail' > "$tmp/prs/6.body"; run 6
eq "inline code at the start of a line is not a fence" "$rc" 0
refused "unclosed code fence" $'text\n~~~\nmore\n'

# --- file names that would break out of the markdown
# unsafe <pr> <branch> <label>: refuse, naming the problem, and write nothing.
unsafe() { pr "$1" "$2" keep; record "$(head_of "$2")"; reset_edits; run "$1"
  eq "$3: exit 1" "$rc" 1; eq "$3: no edit" "$(edits)" 0; has "$3: says why" "$err" "file name"
  eq "$3: one line of message" "$(grep -c . <<<"$err")" 1; }
start t/T-7-tick; file "$B/a\`<img src=x>\`b.png" x; unsafe 7 t/T-7-tick "backtick in a baseline name"
start t/T-8-newline; file src/components/bar.tsx '<b onClick={x} />'; file "tests/e2e/a"$'\n'"$E"$'\n'".spec.ts" x
unsafe 8 t/T-8-newline "newline in a spec name"
start t/T-9-plain; file "$B/Ok (2)_v1.0-final.png" x
pr 9 t/T-9-plain ""; record "$(head_of t/T-9-plain)"; run 9
eq "letters, digits, space and ._-/() are accepted" "$rc" 0

# --- config: taken from the base branch, else this checkout; no key means none
h1c=$(head_of t/T-1-stills); record "$h1c"
file .ai-setup/config.json '{}'
run --dry-run 1; has "a checkout without the key uses the base branch's" "$out" "kind=stills"
G commit -qam noevidence; G push -q origin dev; G fetch -q origin
run --dry-run 1; has "no evidence key: kind none" "$out" "kind=none"
rm "$repo/$p/.ai-setup/runs/ci-sha/$h1c.json"; run --dry-run 1; has "without pipelineCommand the message is as before" "$err" "run pnpm pipeline ci on"
file .ai-setup/config.json '{"pipelineCommand":"make pipe"}'
run --dry-run 1; has "a missing CI record: names the project's pipeline command" "$err" "run make pipe ci on"
record "$h1c"
file .ai-setup/config.json '{"evidence":{"ui":["src/"]}}'
run --dry-run 1; eq "incomplete evidence config: exit 1" "$rc" 1

exit $fail
