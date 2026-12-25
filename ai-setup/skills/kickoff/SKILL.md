---
name: kickoff
description: "Set up a new project folder for an ai-setup team: config, tracker, environments, pipeline, plugins, and the first backlog."
disable-model-invocation: true
---

Run from the repo root with the project folder as the argument (`projects/<name>`). The repo root holds the shared setup; each product lives in its own folder under `projects/`.

1. **Preflight**: `"${AI_SETUP_ROOT}/bin/ai-doctor"`. Docker must be running. GitHub is optional: without a remote, the team works on local branches.
2. **Bootstrap**: `"${AI_SETUP_ROOT}/bin/ai-bootstrap" projects/<name>`. It copies the templates (project `CLAUDE.md`, `.ai-setup/config.json`, personas folder) without overwriting anything, and creates the shared folders: tickets, complaints, and `human-required/`. Copy `ai-setup/templates/rules/*.md` to `<repo>/.claude/rules/<name>-<area>.md`. Prefix every `paths:` glob with `projects/<name>/` and adapt the commands to the stack. A screen that lists data gets ui-check scenes (`ai-setup/templates/ui-check/README.md`). Then install the plugin with project scope (`claude plugin install ai-setup@ai-setup --scope project`) so the hooks run in every session and subagent.
3. **Config**: set `ticketPrefix`, `stopGate` (the fast checks), `testTargets` (testing and production URLs), and `tracker` (`local` until Jira access exists, then `jira` plus `jiraProjectKey`).
4. **Environments**: development, testing and production, each with its own database container that stays running, on project-unique ports. Write the port table and persona accounts into the project `CLAUDE.md`. Credentials go only in gitignored `.env.<env>` files.
5. **Pipeline**: `pnpm pipeline ci | preview | deploy | status`, as described in TEAM.md and the orchestrate skill. Deploys back up production and rehearse migrations on a copy of it.
6. **Plugins** at project scope, if missing: `pstack@cursor-plugins` (`claude plugin marketplace add cursor/plugins`) and `ravn-core@ravn`.
7. **Backlog**: the orchestrator writes the M0 platform tickets itself (scaffold, deploy pipeline, auth), since nothing exists yet for the PM to judge. In parallel, the PM runs `/ai-setup:clone-map` (for a clone) or turns owner requests into M1+ tickets. After kickoff, only the PM creates tickets. Every ticket ID, the orchestrator's M0 tickets included, comes from `"${AI_SETUP_ROOT}/bin/ai-next-id" "$AI_SETUP_TICKETS" <slug>`.

Done when `ai-doctor` passes, all three environments answer their health checks, `pnpm pipeline ci` is green on an empty app, the M0 tickets are `ready`, the project has a `verify-<app>` skill that has run once, its `CLAUDE.md` has a "Rules and their enforcers" table (at least the data-access row), `.ai-setup/classes.tsv` exists, `config.json` lists `riskPaths`, `.claude/rules/` holds the project rules, and `claude plugin list` shows ai-setup enabled.
