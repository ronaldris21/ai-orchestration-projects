# Code review instructions (same for every variant)
Review one calendar redesign as if it were going to production. Input: a diff file, the commit it came from, and the brief (`git show origin/x/CLK-242-ux-bench:projects/hourglass/docs/design/ux-bench/brief.md`). Read more of the code at that commit with `git show <commit>:<path>` and `git grep <text> <commit> -- <path>`, from the repository root. Read only: no checkout, no build, no writes in the repository. Don't look at commit messages, branch names, PRs or tickets.

Look for: wrong times, dates, totals or time zones; daylight-saving and week-start errors; lost or duplicated entries; overlap layout errors; keyboard and screen-reader breaks; focus lost; state that goes stale; errors swallowed; weakened tests; new requests or slow renders; behavior the brief asks for that is missing. Skip style and naming.

For each finding, trace the code path and give a concrete input that goes wrong. Drop anything you can't show. Severity: `blocking` (wrong data, broken flow, inaccessible, or a brief requirement missing) or `minor`.

Write JSON to the path you're given: {"id": "R1", "findings": [{"severity": "blocking", "file": "...", "line": 0, "what": "...", "input": "...", "fix_size": "S|M|L"}], "verdict": "ready | fix first", "test_gaps": ["..."]}. Then reply with only the counts and the two most serious findings.
