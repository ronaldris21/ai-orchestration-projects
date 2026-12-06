---
name: kickoff
description: Set up a new or existing GitHub repo for an ai-setup team: templates, labels, CI, plugins, and the first backlog.
disable-model-invocation: true
---

Run inside the target repo's root.

1. **Preflight**: `"${AI_SETUP_ROOT}/bin/ai-doctor"`. Fix every failing check, or park it as `needs-human`: `gh` not authenticated, a missing remote, and missing tools are all the user's to fix.
2. **Bootstrap**: `"${AI_SETUP_ROOT}/bin/ai-bootstrap"`. It copies the templates (CLAUDE.md, `.claude/settings.json`, `.github/` workflows, PR and issue templates, `.worktreeinclude`, `.ai-setup/config.json`) without overwriting existing files, then creates the labels. Review what it skipped and merge those files by hand.
3. **Plugins**: install pstack and ravn-core at project scope, if missing:
   ```
   claude plugin marketplace add cursor/plugins
   claude plugin install pstack@cursor-plugins --scope project
   ```
   (ravn-core comes from the `ravn` marketplace.)
4. **Project CLAUDE.md**: fill in the stack, the commands (`dev`, `typecheck`, `lint`, `test`, `test:e2e`), the deploy target, and any product-specific rules. Keep it under 100 lines; link to `docs/` for detail.
5. **Config**: set `stopGate` in `.ai-setup/config.json` to the repo's fast check command (for example `pnpm typecheck && pnpm lint && pnpm test`).
6. **Backlog**: for a clone, run `/ai-setup:clone-map`. Otherwise write the M0 scaffold issues through `/ai-setup:orchestrate` intake.
7. Commit on a `chore/ai-setup` branch, open a PR, and merge it once CI is green.

Done when `ai-doctor` passes, labels exist, CI runs on the kickoff PR, and at least the M0 issues are `status:ready`.
