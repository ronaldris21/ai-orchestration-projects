---
name: kickoff
description: "Set up a new project folder for an ai-setup team: config, tracker, environments, pipeline, plugins, and the first backlog."
disable-model-invocation: true
---

Run from the repo root with the project folder as the argument (`projects/<name>`). The repo root holds the shared setup; each product lives in its own folder under `projects/`. A new, empty git repository is enough to start. Replace `<name>` and `<slug>` in the commands and run the blocks in order. The plugin's folder is already written into them, so no variable needs to be set. If you opened this file by its path and the commands still start with a variable, write the plugin's folder there yourself: the one that holds `bin/` and `skills/`.

1. **Preflight**. Docker and other tools are checked once a project's `requiredTools` names them. GitHub is optional: without a remote, the team works on local branches.

   ```bash
   "${CLAUDE_PLUGIN_ROOT}/bin/ai-doctor"
   ```

2. **Bootstrap**. It overwrites nothing and can run again.

   ```bash
   "${CLAUDE_PLUGIN_ROOT}/bin/ai-bootstrap" projects/<name>
   ```

   It writes the project `CLAUDE.md` (with empty port and enforcer tables), `.ai-setup/config.json`, `.ai-setup/classes.tsv`, the starter pipeline `scripts/pipeline.mjs`, the personas folder and `.gitignore` lines; at the repo root `.ai-slot-include`, `human-required/` and the project rules, `.claude/rules/<name>-<area>.md`; and the shared folders for tickets and complaints. The templates name no stack: write yours where a comment says "Yours", in the rules' globs too. A screen that lists data gets ui-check scenes (`${CLAUDE_PLUGIN_ROOT}/templates/ui-check/README.md`).
3. **Config**: set `ticketPrefix`, `stopGate` (the fast checks), `testTargets` (testing and production URLs), `riskPaths`, `requiredTools` (such as `docker`; then run step 1 again), and `tracker` (`local` until Jira access exists, then `jira` plus `jiraProjectKey`). `uiScenes` is off; turn it on once a web UI has its ui-check, and then also write `evidence` (format: the top of the script `ai-pr-evidence`).
4. **Environments**: development, testing and production, each with its own data that never mixes, and where the product runs as a service, on project-unique ports. Fill in the environments table in the project `CLAUDE.md` and add the persona accounts. Credentials go only in gitignored `.env.<env>` files.
5. **Pipeline**: `pipelineCommand` in `config.json` is the one place that says how to run it; the team's texts write it as `<pipeline>`. The starter has `ci`, which runs your `ciStages` in order and writes the record that the merge gates read, and `status`. Write at least one stage: without any, `ci` fails. `preview`, `deploy` and `rollback` only say that they are not set up. A product with environments brings its own script for them, as described in TEAM.md and the orchestrate skill, and points `pipelineCommand` at it. Its `ci` writes the same record (what counts: the script `ai-ci-record`), and its deploys back up production and rehearse migrations on a copy of it.
6. **Plugins** at project scope, so the hooks and playbooks run in every session and subagent. List what is there first:

   ```bash
   claude plugin list
   ```

   Then install what that list does not show at project scope:

   ```bash
   claude plugin install ai-setup@ai-setup --scope project
   claude plugin marketplace add cursor/plugins --scope project
   claude plugin install pstack@cursor-plugins --scope project
   claude plugin marketplace add ravnhq/ravn-core --scope project
   claude plugin install ravn-core@ravn --scope project
   ```

7. **Worktree pool**. Builders lease their worktrees with `ai-slot`, which needs [treehouse](https://github.com/kunchenguid/treehouse) and a `treehouse.toml`. Where treehouse is not installed, ask the user to install it (TEAM.md, "Never block on the human") and run this block again before the first builder.

   ```bash
   if [ -f treehouse.toml ]; then echo "treehouse.toml exists"
   elif [ -x "$HOME/.local/bin/treehouse" ]; then "$HOME/.local/bin/treehouse" init
   else echo "treehouse is not installed, so no treehouse.toml was made"; fi
   ```

8. **First commit and branches**. Tickets branch from `dev`, releases go `dev` → `testing` → `main`. First look at what is there; no env file, key or credentials may show up in this list:

   ```bash
   git status --short --untracked-files=all
   ```

   ```bash
   "${CLAUDE_PLUGIN_ROOT}/bin/ai-first-commit" projects/<name>
   ```

   In a new repository (nobody else's commit, here or on a remote) it commits everything under `projects/<name>` and what steps 2, 6 and 7 wrote at the root, makes `main`, `dev` and `testing` at that commit, and pushes the three when there is an `origin`. Before the push it lists what it took beside the files of those steps. What steps 4 and 5 wrote elsewhere stays out and goes through a ticket branch. Its exit code says what comes next:

   - **0**: done. It can run again and then changes nothing.
   - **3**: the repository already holds work, a README made by GitHub included. Nothing was changed. Follow the steps it prints: a setup branch, a pull request with the files it names one by one, and after the merge the owner makes `dev` and `testing` from the default branch. Step 9 can start meanwhile; builders wait for `dev`.
   - **4**: nothing was changed. Fix what it names (an env or key file, something else staged, a remote that did not answer), then run it again.
   - **1**: a git command failed and nothing was pushed. Fix what git says, then run it again.

9. **Backlog**: the orchestrator writes the M0 platform tickets itself (scaffold, deploy pipeline, auth), since nothing exists yet for the PM to judge. In parallel, the PM runs `/ai-setup:clone-map` (for a clone) or turns owner requests into M1+ tickets. After kickoff, only the PM creates tickets. Every ticket ID, the orchestrator's M0 tickets included, comes from the first command below: it prints the ID and reserves `<ID>-<slug>.md`, and you write the ticket over that file (`${CLAUDE_PLUGIN_ROOT}/rules/TICKETS.md`). Every log line starts with the UTC time the second one prints.

   ```bash
   "${CLAUDE_PLUGIN_ROOT}/bin/ai-next-id" projects/<name>/.ai-setup/tickets <slug>
   date -u +%Y-%m-%dT%H:%MZ
   ```

Done when `ai-doctor` passes, all three environments answer their health checks, `<pipeline> ci` is green on an empty app, the M0 tickets are `ready`, the project has a `verify-<app>` skill that has run once, its `CLAUDE.md` has a filled "Rules and their enforcers" table (at least the data-access row), `.ai-setup/classes.tsv` exists, `config.json` lists `riskPaths`, `.claude/rules/` holds the project rules, `dev` and `testing` exist, and the plugin list of step 6 shows ai-setup enabled.
