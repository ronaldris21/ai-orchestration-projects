---
paths: ["ai-setup/**"]
---
# ai-setup (the reusable team plugin)
- Keep it project-agnostic: project names, ports and paths belong in `projects/<name>/`, not here.
- Encode before you write prose, in this order: a test, lint or script that fails (`bin/*`) → a hook (`hooks/hooks.json`) → a path-scoped rule (`templates/rules/`, copied into each project's `.claude/rules/`) → one line in TEAM.md or an agent file. A code comment never counts as a rule.
- Register every enforcer in the project's `.ai-setup/classes.tsv` and its CLAUDE.md enforcers table.
- Changes go through a PR into `main` with the `ai-setup` label (add `from-talks` with the talk links in the body when a talk inspired it). Before it is ready or merged, run `ai-setup/tests/run-all.sh` from a project folder on its head. Merge it, run `bin/ai-sync-tooling`, then `claude plugin update ai-setup@ai-setup`.
- Before a PR, run `ai-setup/bin/ai-selftest --version-later --no-suites` and fix every `FAIL` (`run-all.sh`, above, runs the suites). `--version-later` marks the version as not checked because the batch raises it; leave it out when your PR raises `plugin.json`'s version itself.
- Every script passes `bash -n` and has been run once on a real case before commit.
- A gate or a hook never takes a text it could not read for an empty one. Read in one of three ways: a pipe, with the status of its tool checked (`printf '%s\n' "$x" | grep ... || [ $? = 1 ] || refuse`, and no `grep -q` or `head` under `pipefail`); split in memory (`split` in `ai-guard`); or `done <<<"$x" || refuse "..."`, where the loop's last command can't fail. `ai-guard` takes only the first two: `tests/ai-temp-file-cases.sh` fails on a here-string or here-document in it.
- A new script comes with `tests/<name>-cases.sh`. `tests/run-all.sh` finds it and passes it on exit 0 with at least one `ok` line and no `FAIL` line. A case stubs every tool that reaches outside its temp folder.
