#!/usr/bin/env bash
# ai-evidence-gif against a throwaway repo, a fake record command and a fake ffmpeg.
set -uo pipefail
s=${1:-$(cd "$(dirname "$0")/.." && pwd)/bin/ai-evidence-gif}
unset AI_SETUP_PROJECT
tmp=$(mktemp -d) && tmp=$(cd "$tmp" && pwd -P); trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/bin" "$tmp/lean" "$tmp/t"
export TMPDIR="$tmp/t" PATH="$tmp/bin:$PATH" T="$tmp"
cat > "$tmp/bin/rec" <<'EOF'
#!/usr/bin/env bash
echo "$PWD $*" >> "$T/recorded"
v=$EVIDENCE_DIR/results/flow
mkdir -p "$v"
case ${MODE:-} in
  zero) exit 0 ;;
  two) : > "$v/a.webm" ;;
  hang) : > "$v/video.webm"; : > "$T/hanging"; sleep 30 ;;
esac
echo video > "$v/video.webm"
[ "${MODE:-}" != fails ]
EOF
cat > "$tmp/bin/ffmpeg" <<'EOF'
#!/usr/bin/env bash
echo "$*" > "$T/ffmpeg"
[ "${MODE:-}" != noffmpeg ] || exit 1
echo "gif ${MARK:-1}" > "${@: -1}"
EOF
chmod +x "$tmp/bin/"*
for tool in bash git jq dirname ls grep mkdir find id mktemp mv rm wc; do ln -s "$(command -v "$tool")" "$tmp/lean/$tool"; done
ln -s "$tmp/bin/rec" "$tmp/lean/rec"

fail=0
# is <name> <command...>: ok when the command succeeds.
is() { local n=$1; shift; if "$@"; then echo "ok    $n"; else echo "FAIL  $n (rc=${rc:-}): ${msg:-}"; fail=1; fi; }
repo=$tmp/repo p=projects/app gifs=$tmp/repo/projects/app/.ai-setup/.state/evidence
G() { git -C "$repo" -c user.name=t -c user.email=t@t "$@"; }
git init -q "$repo"
mkdir -p "$repo/$p/.ai-setup/runs/ci-sha"
echo '{"evidence":{"record":"rec --flow"}}' > "$repo/$p/.ai-setup/config.json"
printf '**/.ai-setup/runs/\n**/.ai-setup/.state/\n**/.ai-setup/tickets/\n**/.ai-setup/complaints/\nhuman-required/\n' > "$repo/.gitignore"
G add -A; G commit -qm base
sha=$(G rev-parse HEAD); gif=$gifs/CLK-1-${sha:0:12}.gif
ci() { echo "{\"sha\":\"$sha\",\"endSha\":\"$sha\",\"clean\":true,\"ok\":$1}" > "$repo/$p/.ai-setup/runs/ci-sha/$sha.json"; }
run() { rm -f "$tmp/recorded"; msg=$(cd "${dir:-$repo/$p}" && "$s" "${1:-CLK-1}" 2>&1); rc=$?; }
left() { [ -n "$(ls -A "$tmp/t")" ]; }
refused() { [ $rc = 1 ] && [ ! -e "$gif" ] && ! left; }

run; is "no CI record: refused, nothing recorded" [ $rc = 1 -a ! -e "$tmp/recorded" -a ! -e "$gif" ]
ci false; run; is "red CI record: refused" refused
ci true
echo x > "$repo/$p/new"; run; is "dirty tree: refused" refused; rm "$repo/$p/new"
for m in fails zero two noffmpeg; do MODE=$m run; is "$m: exit 1, no GIF, no temp folder" refused; done
run '../x'; is "a path for an ID: refused" [ $rc = 1 -a ! -e "$tmp/recorded" ]
PATH=$tmp/lean run; is "ffmpeg missing: says how to get it, records nothing" [ $rc = 1 -a ! -e "$tmp/recorded" -a -z "${msg##*brew install ffmpeg*}" ]

run
is "success: exit 0 and the path, named for the commit" [ $rc = 0 -a "${msg##*$'\n'}" = "$gif" -a -f "$gif" ]
is "the command runs in the project folder with the ID" grep -qx "$repo/$p --flow CLK-1" "$tmp/recorded"
is "ffmpeg reads at most 15 s of the recording" grep -q -- '-t 15 -i .*video\.webm' "$tmp/ffmpeg"
is "success leaves no temp folder" eval '! left'
MARK=2 run; is "a second run on the commit replaces the file" [ "$(cat "$gif")" = "gif 2" -a "$(ls "$gifs" | wc -l)" -eq 1 ]
G worktree add -q "$tmp/wt" -b other
rm "$gif"; dir=$tmp/wt/$p run; is "from a worktree: the GIF lands in the main checkout" [ $rc = 0 -a -f "$gif" ]

# Ctrl-C signals the whole process group. perl undoes an ignored SIGINT, which a shell could not trap.
rm "$gif"
set -m; (cd "$repo/$p" && MODE=hang exec perl -e '$SIG{INT}="DEFAULT"; exec @ARGV' "$s" CLK-1) >/dev/null 2>&1 & pid=$!; set +m
for _ in $(seq 300); do [ -e "$tmp/hanging" ] && break; sleep 0.1; done
kill -INT -- "-$pid"; wait $pid; rc=$?
is "Ctrl-C: exit 130, no GIF, no temp folder" [ $rc = 130 -a -e "$tmp/hanging" -a ! -e "$gif" -a -z "$(ls -A "$tmp/t")" ]

mkdir "$tmp/t/ai-evidence.killed" "$tmp/t/ai-evidence.live01" "$tmp/t/someone.else"
touch -t 202001010000 "$tmp/t/ai-evidence.killed" "$tmp/t/someone.else"
run; is "only an old leftover of its own is removed" [ "$(ls "$tmp/t" | tr '\n' ' ')" = "ai-evidence.live01 someone.else " ]

# old <n> <bytes>: a sparse GIF of an earlier run; a higher n is older.
old() { local f; f=$gifs/CLK-2-$(printf '%012d' "$1").gif; dd if=/dev/zero of="$f" bs=1 count=0 seek="$2" 2>/dev/null; touch -t "2020010100$((59 - $1))" "$f"; }
there() { [ -e "$gifs/CLK-2-$(printf '%012d' "$1").gif" ]; }
for n in $(seq 25); do old "$n" 10; done
echo mine > "$gifs/notes.txt"; : > "$gifs/CLK-2-short.gif"; echo keep > "$tmp/target"
ln -s "$tmp/target" "$gifs/CLK-3-aaaaaaaaaaaa.gif"; mkdir "$gifs/CLK-3-bbbbbbbbbbbb.gif"
touch -t 201901010000 "$gifs/notes.txt" "$gifs/CLK-2-short.gif" "$gifs/CLK-3-bbbbbbbbbbbb.gif"
touch -h -t 201901010000 "$gifs/CLK-3-aaaaaaaaaaaa.gif"
run
is "prune by count: the newest 20 stay" eval 'there 19 && ! there 20 && ! there 25 && [ -f "$gif" ]'
is "other files, a folder and a symlink survive" [ -f "$gifs/notes.txt" -a -f "$gifs/CLK-2-short.gif" -a -d "$gifs/CLK-3-bbbbbbbbbbbb.gif" -a -L "$gifs/CLK-3-aaaaaaaaaaaa.gif" -a -f "$tmp/target" ]
rm -f "$gifs"/CLK-2-0*.gif
old 1 20000000; old 2 20000000; old 3 20000000; old 4 10
run; is "prune by size: stops at 50 MB, nothing older is kept" eval 'there 2 && ! there 3 && ! there 4 && [ -f "$gif" ]'

echo '{"evidence":{}}' > "$repo/$p/.ai-setup/config.json"
run; is "no evidence.record: not configured, exit 0, nothing run" [ $rc = 0 -a ! -e "$tmp/recorded" -a -z "${msg##*not configured*}" ]
is "the script has no way to send anything" eval '! grep -qwE "gh|curl|wget|scp|rsync|ssh|nc" "$s"'
exit $fail
