---
name: kickoff
description: "Set up a new project folder for an ai-setup team: config, tracker, environments, pipeline, plugins, and the first backlog."
disable-model-invocation: true
---

Run from the repo root with the project folder as the argument (`projects/<name>`). The repo root holds the shared setup; each product lives in its own folder under `projects/`. A new, empty git repository is enough to start. Replace `<name>` and `<slug>` in the commands and run the blocks in order. The plugin's folder is already written into them, so no variable needs to be set.

1. **Preflight**. Docker must be running. GitHub is optional: without a remote, the team works on local branches.

   ```bash
   "${CLAUDE_PLUGIN_ROOT}/bin/ai-doctor"
   ```

2. **Bootstrap**. It overwrites nothing and can run again.

   ```bash
   "${CLAUDE_PLUGIN_ROOT}/bin/ai-bootstrap" projects/<name>
   ```

   It writes the project `CLAUDE.md` (with empty port and enforcer tables), `.ai-setup/config.json`, `.ai-setup/classes.tsv`, the personas folder and `.gitignore` lines; at the repo root `.ai-slot-include`, `human-required/` and the project rules, `.claude/rules/<name>-<area>.md`; and the shared folders for tickets and complaints. Adapt the rules' globs and commands to the stack. A screen that lists data gets ui-check scenes (`${CLAUDE_PLUGIN_ROOT}/templates/ui-check/README.md`).
3. **Config**: set `ticketPrefix`, `stopGate` (the fast checks), `testTargets` (testing and production URLs), `riskPaths`, and `tracker` (`local` until Jira access exists, then `jira` plus `jiraProjectKey`). `uiScenes` is off; turn it on once a web UI has its ui-check.
4. **Environments**: development, testing and production, each with its own database container that stays running, on project-unique ports. Fill in the port table in the project `CLAUDE.md` and add the persona accounts. Credentials go only in gitignored `.env.<env>` files.
5. **Pipeline**: `pnpm pipeline ci | preview | deploy | status`, as described in TEAM.md and the orchestrate skill. Deploys back up production and rehearse migrations on a copy of it.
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

8. **First commit and branches**. Tickets branch from `dev`, releases go `dev` → `testing` → `main`. The second block commits what is staged plus what steps 2, 6 and 7 wrote, so first list what is there and stage what steps 4 and 5 wrote (never an env file):

   ```bash
   git status --short --untracked-files=all
   ```

   ```bash
   if git rev-parse -q --verify refs/heads/dev >/dev/null || git rev-parse -q --verify refs/remotes/origin/dev >/dev/null; then
     echo "dev exists, so nothing is committed here: take these files through a ticket branch and its PR into dev"
   else
     git rev-parse -q --verify HEAD >/dev/null || git symbolic-ref HEAD refs/heads/main
     for f in projects/<name> .claude/rules .claude/settings.json human-required .ai-slot-include treehouse.toml; do
       [ ! -e "$f" ] || git add -- "$f"
     done
     git diff --cached --quiet || git commit -m "chore: set up ai-setup for <name>"
     for b in main testing dev; do git show-ref -q --verify "refs/heads/$b" || git branch "$b"; done # dev last: it marks the step done
   fi
   if git remote get-url origin >/dev/null 2>&1 && ! git rev-parse -q --verify refs/remotes/origin/dev >/dev/null; then
     git push -u origin main dev testing
   fi
   ```

9. **Backlog**: the orchestrator writes the M0 platform tickets itself (scaffold, deploy pipeline, auth), since nothing exists yet for the PM to judge. In parallel, the PM runs `/ai-setup:clone-map` (for a clone) or turns owner requests into M1+ tickets. After kickoff, only the PM creates tickets. Every ticket ID, the orchestrator's M0 tickets included, comes from the first command below: it prints the ID and reserves `<ID>-<slug>.md`, and you write the ticket over that file (`${CLAUDE_PLUGIN_ROOT}/rules/TICKETS.md`). Every log line starts with the UTC time the second one prints.

   ```bash
   "${CLAUDE_PLUGIN_ROOT}/bin/ai-next-id" projects/<name>/.ai-setup/tickets <slug>
   date -u +%Y-%m-%dT%H:%MZ
   ```

Done when `ai-doctor` passes, all three environments answer their health checks, `pnpm pipeline ci` is green on an empty app, the M0 tickets are `ready`, the project has a `verify-<app>` skill that has run once, its `CLAUDE.md` has a filled "Rules and their enforcers" table (at least the data-access row), `.ai-setup/classes.tsv` exists, `config.json` lists `riskPaths`, `.claude/rules/` holds the project rules, `dev` and `testing` exist, and the plugin list of step 6 shows ai-setup enabled.
