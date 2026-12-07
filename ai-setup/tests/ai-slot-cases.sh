#!/usr/bin/env bash
# ai-slot: refuses remote-looking branch arguments (origin/x, remotes/x, refs/x, any remote-tracking ref)
# and still leases for bare names. Throwaway repo plus a fake treehouse, so no real pool slot is used.
set -uo pipefail
bin="$(cd "$(dirname "$0")/../bin" && pwd)/ai-slot"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
repo=$tmp/repo
G() { git -C "$repo" "$@"; }
git init -q --bare "$tmp/origin.git"
git init -q -b dev "$repo"; G config user.email t@t; G config user.name t; G remote add origin "$tmp/origin.git"
echo base > "$repo/README.md"; G add -A; G commit -qm base; G push -q origin dev
G branch testing; G push -q origin testing; G branch -D testing >/dev/null
G remote add upstream "$tmp/origin.git"; G fetch -q upstream; G config checkout.defaultRemote origin

mkdir -p "$tmp/bin"
cat > "$tmp/bin/treehouse" <<'EOS'
#!/usr/bin/env bash
[ "$1" = get ] || exit 1
base=dev branch=""
while [ $# -gt 0 ]; do case $1 in --base) base=$2; shift ;; -b) branch=$2; shift ;; esac; shift; done
dir=$(mktemp -d "$FAKE_POOL/wt.XXXXXX")
if [ -n "$branch" ]; then git worktree add -q -b "$branch" "$dir" "origin/$base"; else git worktree add -q --detach "$dir" origin/dev; fi
echo "$dir"
EOS
chmod +x "$tmp/bin/treehouse"; mkdir -p "$tmp/pool"
export TREEHOUSE="$tmp/bin/treehouse" FAKE_POOL="$tmp/pool"

fail=0
ok() { printf 'ok    %s\n' "$1"; }
bad() { printf 'FAIL  %s\n' "$1"; fail=1; }
run() { (cd "$repo" && "$bin" "$@" 2>"$tmp/err"); }
refuses() { local label=$1 branch=$2 out
  out=$(run "$branch" holder); local rc=$?
  if [ $rc -ne 0 ] && [ -z "$out" ] && grep -q "bare name" "$tmp/err" && grep -q "git checkout --detach" "$tmp/err" \
     && ! G show-ref --verify --quiet "refs/heads/$branch" && ! G show-ref --verify --quiet "refs/heads/${branch#refs/heads/}"; then
    ok "refuses $label"; else bad "refuses $label (rc=$rc, out='$out', err: $(tr '\n' ' ' < "$tmp/err"))"; fi; }

refuses "origin/testing"               origin/testing
refuses "remotes/origin/testing"       remotes/origin/testing
refuses "refs/heads/feature"           refs/heads/feature
refuses "refs/remotes/origin/testing"  refs/remotes/origin/testing
refuses "remote-tracking ref upstream/testing" upstream/testing
if G show-ref --verify --quiet refs/heads/origin/testing; then bad "no local branch literally named origin/testing"; else ok "no local branch literally named origin/testing"; fi

slot=$(run t/T-1-new dev) && [ -d "$slot" ] && [ "$(G -C "$slot" branch --show-current)" = t/T-1-new ] \
  && ok "new branch t/T-1-new is leased" || bad "new branch t/T-1-new is leased ($(cat "$tmp/err"))"
slot=$(run testing holder) && [ -d "$slot" ] && [ "$(G -C "$slot" branch --show-current)" = testing ] \
  && ok "bare name testing (exists on origin) is leased" || bad "bare name testing is leased ($(cat "$tmp/err"))"
G push -q origin t/T-1-new
slot=$(run t/T-2-stacked holder t/T-1-new) && [ -d "$slot" ] \
  && ok "stacked base argument still works" || bad "stacked base argument still works ($(cat "$tmp/err"))"
slot=$(run t/T-3-ob holder origin/dev) && [ -d "$slot" ] \
  && ok "base may carry an origin/ prefix" || bad "base may carry an origin/ prefix ($(cat "$tmp/err"))"
exit $fail
