# Log the GitHub CLI in (for pull requests)

**What:** authenticate `gh` (installed tonight) so agents can open PRs on github.com/ronaldris21/ai-orchestration-projects.
**Why:** every change ships as a PR with its ticket and references. Pushing branches already works through your git keychain; opening PRs needs `gh`.

**Steps:** in a terminal, run `gh auth login`, then pick GitHub.com → HTTPS → "Login with a web browser", and approve.

**Done when:** `gh auth status` shows you logged in, and the orchestrator opens the CLK-1 PR.

**Resolved 2026-12-05 22:35:** `gh auth status` shows ronaldris21 logged in; `gh repo view` returns viewerPermission ADMIN.
