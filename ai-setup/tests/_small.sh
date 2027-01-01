# Sourced by the suites that run a script where a file of the size it needs can't be written.
# small <blocks of 512 bytes> <command...>: the limit holds for the command only, and for every file it writes, so send its
# output through a pipe or $( ), never to a file. BASH_COMPAT makes bash 5 read a short text the way bash 3.2 does.
small() { (trap '' XFSZ; export BASH_COMPAT=5.0; ulimit -S -f "$1" || exit 97; shift; "$@"); }
