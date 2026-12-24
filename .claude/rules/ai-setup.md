---
paths: ["ai-setup/**"]
---
# ai-setup (the reusable team plugin)
- Keep it project-agnostic: project names, ports and paths belong in `projects/<name>/`, not here.
- Encode before you write prose, in this order: a test, lint or script that fails (`bin/*`) → a hook (`hooks/hooks.json`) → a path-scoped rule (`templates/rules/`, copied into each project's `.claude/rules/`) → one line in TEAM.md or an agent file. A code comment never counts as a rule.
- Register every enforcer in the project's `.ai-setup/classes.tsv` and its CLAUDE.md enforcers table.
- Changes go through a PR into `main` with the `ai-setup` label (add `from-talks` with the talk links in the body when a talk inspired it). Merge it, run `bin/ai-sync-tooling`, then `claude plugin update ai-setup@ai-setup`.
- Every script passes `bash -n` and has been run once on a real case before commit.
- A new script comes with `tests/<name>-cases.sh`, printing `ok` and `FAIL` lines; `tests/run-all.sh` finds it. A case stubs `gh`, `treehouse` and every other tool that reaches outside its temp folder.
