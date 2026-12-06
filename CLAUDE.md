# ai-adoption-learning

A repo where an autonomous agent team (the `ai-setup` plugin) builds real products end to end.

## Layout
- `ai-setup/`: the reusable team plugin (agents, skills, hooks, rules). Installable from this repo's marketplace (`.claude-plugin/marketplace.json`). Changes here should make sense for *any* project.
- `projects/<name>/`: one self-contained product per folder, with its own `CLAUDE.md`, `.ai-setup/config.json`, environments and pipeline. Work on a product happens inside its folder.
- `human-required/open/`: asks only the user can do (accounts, MCP connections, payments). `done/` holds resolved ones. Format: `ai-setup/rules/TEAM.md` → "Never block on the human".
- `PLAN.md`: the current experiment's plan and schedule.

## Port registry (avoid clashes between projects)
| project | dev app | `pnpm dev` | dev db | test app | test db | prod app | prod db | previews |
|---|---|---|---|---|---|---|---|---|
| hourglass | 3000 (`app-dev`) | 3001 | 54321 | 3100 | 54322 | 3200 | 54323 | 3300–3399 |

Database MCP (SSE, `127.0.0.1` only): hourglass `mcp-dev` 3400, `mcp-test` 3401, `mcp-prod` 3402 (restricted). Start with `docker compose -f infra/docker-compose.yml -f infra/docker-compose.mcp.yml up -d --no-deps pgmcp-dev pgmcp-test pgmcp-prod mcp-dev mcp-test mcp-prod` from `projects/hourglass`.
