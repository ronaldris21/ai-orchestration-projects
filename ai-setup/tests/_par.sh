# Sourced by the slow suites, so that cases that don't depend on each other run side by side. A case can't get lost on
# the way: each job writes its own file, removed only once par_done has printed it, and run-all.sh fails a suite that
# leaves one behind, however it ended. Output comes in the order the work was started.
# The caller has a `fail` variable, which whatever goes wrong here sets to 1.
par_n=0 par_pids=() par_files=() par_names=() par_dir="" par_part="" par_count=0
par_tmp=${TMPDIR:-/tmp}   # where run-all.sh looks: a suite may change TMPDIR later
# par <command...>: starts it in the background once fewer than ${PAR_JOBS:-4} jobs run. It must not change anything
# that another one reads, has to print its case lines (ok/FAIL) itself, and has to end with status 0.
par() {
  [ -n "$par_dir" ] || par_dir=$(mktemp -d "$par_tmp/par.XXXXXX") || exit 1
  while [ "$(jobs -rp | wc -l)" -ge "${PAR_JOBS:-4}" ]; do sleep 0.05; done
  par_n=$((par_n + 1))
  par_files[par_n]=$(mktemp "$par_dir/XXXXXX") || exit 1
  # What par_done calls a job that crashed or stayed silent: on one line, and short. No local: the job would see it.
  par_names[par_n]="$*"
  par_names[par_n]=${par_names[par_n]//[[:cntrl:]]/ }
  [ "${#par_names[par_n]}" -le 100 ] || par_names[par_n]=${par_names[par_n]:0:100}...
  "$@" > "${par_files[par_n]}" 2>&1 < /dev/null &
  par_pids[par_n]=$!
}
# par_done: waits for all that par started and prints it.
par_done() {
  local i rc f
  [ "$par_n" -gt 0 ] || { echo "FAIL  par_done: nothing was started"; fail=1; return 0; }
  for ((i = 1; i <= par_n; i++)); do
    f=${par_files[i]}
    wait "${par_pids[i]}"; rc=$?
    cat "$f"
    [ "$rc" = 0 ] || { echo "FAIL  side-by-side run $i of $par_n ended with exit $rc: ${par_names[i]}"; fail=1; }
    grep -qE '^(ok|FAIL)' "$f" || { echo "FAIL  side-by-side run $i of $par_n reported no case: ${par_names[i]}"; fail=1; }
    ! grep -q '^FAIL' "$f" || fail=1
    rm -f "$f"
  done
  rmdir "$par_dir" 2>/dev/null || { echo "FAIL  par_done: a job's output is left over (par in a subshell?)"; fail=1; }
  par_dir="" par_n=0 par_pids=() par_files=() par_names=()
}

# A slow suite whose cases follow each other splits them into parts: `par_parts <n> "$@"` near its top, then blocks
#   while part <i>; do <cases>; done
# for i from 1 to n. Each part runs in its own copy of the suite, side by side, with its own fixtures; with STOP_AT_RED
# every part runs in this shell, one after another. A case printed outside the blocks, a part that reports no case or
# does not run to its `done`, and a part number the suite does not have all fail it.
par_parts() {
  local p
  [[ "$1" =~ ^[1-9][0-9]*$ ]] || { echo "FAIL  par_parts: '$1' is not a number of parts"; exit 1; }
  par_count=$1; shift
  [ -z "${AI_PART:-}${STOP_AT_RED:-}" ] || return 0
  for ((p = 1; p <= par_count; p++)); do par par_copy "$p" "$@"; done
  par_done
  exit "$fail"
}
# par_copy <i> [args...]: the copy of the suite that runs part i. Its cases are the lines between the part's marks: a
# case line anywhere else runs in every copy.
par_copy() {
  AI_PART=$1 bash "$0" "${@:2}" 2>&1 | LC_ALL=C awk '
    /^-- part [0-9]+$/ { inside = 1; next }
    /^-- end of part [0-9]+$/ { inside = 0; next }
    { print }
    /^(ok|FAIL)/ && !inside { loose = 1 }
    END { if (loose) print "FAIL  a case outside any part"; if (inside) print "FAIL  a part did not run to its end" }'
  local st=("${PIPESTATUS[@]}")
  return $((st[0] ? st[0] : st[1]))
}
# part <i>: the condition of a part's `while`. True once, in the copy that runs it; false when the loop comes round.
part() {
  if [ -n "$par_part" ] && [ "$par_part" = "$1" ]; then par_part=""; echo "-- end of part $1"; return 1; fi
  [ -z "$par_part" ] || { echo "FAIL  part $1 inside part $par_part"; fail=1; return 1; }
  [[ "${1:-}" =~ ^[1-9][0-9]*$ ]] && [ "$1" -le "$par_count" ] || { echo "FAIL  unknown part '${1:-}': par_parts says $par_count"; fail=1; return 1; }
  [ -z "${AI_PART:-}" ] || [ "$AI_PART" = "$1" ] || return 1
  par_part=$1; echo "-- part $1"
}
