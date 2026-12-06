# Claude Code primitives for a multi-agent setup

Researched 2026-12-05 from official docs (code.claude.com). Items marked [unverified] still need checking.

## Packaging: plugin + private marketplace

- A plugin can hold skills, agents, commands, hooks (`hooks/hooks.json`), MCP servers (`.mcp.json`), output styles,
  `bin/` executables, monitors, and `userConfig` prompts. The manifest goes at `.claude-plugin/plugin.json`.
  https://code.claude.com/docs/en/plugins/components.md
- Gotchas:
  - A `CLAUDE.md` at the plugin root is **not loaded**. Put instructions in skills.
  - Plugin subagents ignore `permissionMode`, `hooks`, `mcpServers` and `initialPrompt`. Hooks go in the plugin's
    `hooks/hooks.json`. `isolation: worktree` works.
- Install:
  - From a marketplace repo: `/plugin marketplace add owner/repo`, then `/plugin install name@owner`.
  - From a script: `claude plugin install name@owner --scope project`.
  - Local development: `claude --plugin-dir ./ai-setup`, or `/plugin marketplace add ./path`.
- Keep repo-specific rules in the project's `.claude/` folder, and everything reusable in the plugin.

## Multi-agent primitives

- **Subagents**: frontmatter fields are `name`, `description`, `tools`, `disallowedTools`, `model`, `permissionMode`,
  `maxTurns`, `skills`, `mcpServers`, `hooks`, `memory`, `background`, `isolation: worktree`, `effort`, `color`.
  https://code.claude.com/docs/en/sub-agents.md
- **Worktrees**: `claude -w ticket-123` creates `.claude/worktrees/ticket-123`. Use `.worktreeinclude` to copy `.env`
  files into each worktree. https://code.claude.com/docs/en/worktrees.md
- **Agent teams** (`CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`): experimental, interactive only, one team per session,
  no resume. A poor fit for a headless orchestrator. https://code.claude.com/docs/en/agent-teams.md
- **Headless**: `claude -p ... --agent builder --worktree t-123 --output-format json --max-budget-usd 5`. Other useful
  flags: `--permission-prompts none`, `--resume`. https://code.claude.com/docs/en/headless.md
- **Agent SDK** (`@anthropic-ai/claude-agent-sdk`): use it if the orchestrator should be code.

## Hooks for the loop

- `Stop` hook that runs the test gate: exiting with code 2 feeds stderr back and keeps the agent working. Cap retries
  with a counter file. Loop-guard field `stop_hook_active` [unverified].
- `PostToolUse` on `Edit|Write` → lint changed files.
- `SessionStart` → print git status and the current ticket.
- `Notification` (`permission_prompt|idle_prompt`) → push alert to the phone (ntfy or Pushover).
- `${CLAUDE_PROJECT_DIR}` stays at the main checkout inside worktrees. Read `cwd` from the hook input instead.
  https://code.claude.com/docs/en/hooks.md

## GitHub

- `anthropics/claude-code-action@v1`, installed with `/install-github-app`. Auth is either `ANTHROPIC_API_KEY` or
  `CLAUDE_CODE_OAUTH_TOKEN` from `claude setup-token`, which uses the subscription. Supports `@claude` mentions and
  automated PR review via `prompt` + `plugins`. https://code.claude.com/docs/en/github-actions.md

## Unattended running and alerts

- Cloud scheduled tasks (research preview) take schedule, API or GitHub triggers and push to `claude/` branches.
  https://code.claude.com/docs/en/routines.md
- `/loop` only runs while the session is open.
- Phone alerts: Notification hook → ntfy/Pushover; Channels (Telegram/Discord, research preview); Remote Control
  from the mobile app.

## Memory and learning

- Keep each CLAUDE.md under 200 lines. Put path-specific rules in `.claude/rules/`. Auto memory loads the first
  200 lines of MEMORY.md. https://code.claude.com/docs/en/memory.md
- Retro → a reviewed PR against the plugin, never silent edits. Regression-test setup changes with
  `claude plugin eval` (check `--help`; docs page unconfirmed).
