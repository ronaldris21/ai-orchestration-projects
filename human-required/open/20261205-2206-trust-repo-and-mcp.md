# Trust the repo in Claude Desktop, and approve the database MCP servers

**What:** ~~(1) click **Trust repository**~~ ✅ done (the desktop builder session started at ~22:40). (1) click **Trust repository** on the session "Builder: CLK-1 platform scaffold" (it's waiting for that). (2) When a session asks to enable the project MCP servers `hourglass-db-dev`, `hourglass-db-test` and `hourglass-db-prod` (from `.mcp.json`), approve them.
**Why:** without trust, agents can't run as separate sessions you can watch, so they run as hidden background agents inside the orchestrator instead (that's how CLK-1 is running now). The MCP servers give agents direct database access, with production read-only.

**Done when:** the orchestrator can start a builder session in this repo, and an agent runs `select version()` through each hourglass-db MCP server.
