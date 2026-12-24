# Sourced by the slow suites, so that cases that don't depend on each other run side by side. Output comes in the order
# the work was started, and par_done fails whatever did not report: a case can't get lost on the way.
# The caller has a `fail` variable, which par_done sets to 1.
par_n=0 par_pids=() par_dir=""
# par <command...>: starts it in the background once fewer than ${PAR_JOBS:-4} jobs run. It must not change anything
# that another one reads, has to print its case lines (ok/FAIL) itself, and has to end with status 0.
par() {
  [ -n "$par_dir" ] || par_dir=$(mktemp -d) || exit 1
  while [ "$(jobs -rp | wc -l)" -ge "${PAR_JOBS:-4}" ]; do sleep 0.05; done
  par_n=$((par_n + 1))
  "$@" > "$par_dir/$par_n" 2>&1 < /dev/null &
  par_pids[par_n]=$!
}
# par_done: waits for all that par started and prints it.
par_done() {
  local i rc
  [ "$par_n" -gt 0 ] || { echo "FAIL  par_done: nothing was started"; fail=1; return 0; }
  for ((i = 1; i <= par_n; i++)); do
    wait "${par_pids[i]}"; rc=$?
    cat "$par_dir/$i"
    [ "$rc" = 0 ] || { echo "FAIL  side-by-side run $i of $par_n ended with exit $rc"; fail=1; }
    grep -qE '^(ok|FAIL)' "$par_dir/$i" || { echo "FAIL  side-by-side run $i of $par_n reported no case"; fail=1; }
    ! grep -q '^FAIL' "$par_dir/$i" || fail=1
  done
  rm -rf "${par_dir:?}"; par_dir="" par_n=0 par_pids=()
}
# par_parts <suite> [args...]: runs the suite once per `if part <n>; then` block it has, side by side, then exits.
par_parts() {
  local p fail=0
  for p in $(sed -n 's/^[[:space:]]*if[[:space:]][[:space:]]*part[[:space:]][[:space:]]*\([0-9][0-9]*\).*/\1/p' "$1" | sort -un); do par env PART="$p" bash "$@"; done
  par_done
  exit "$fail"
}
