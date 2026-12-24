#!/usr/bin/env bash
# run-all.sh runs *-cases.sh only: this is how it runs ai-sprint's node cases.
exec node "$(dirname "$0")/ai-sprint-cases.cjs"
