---
paths: ["projects/hourglass/scripts/**", "projects/hourglass/infra/**"]
---
# Scripts and infra (Hourglass)
- `pnpm pipeline <name>` and `pnpm run pipeline <name>` both run the script (CLK-109: `pipelineBase` in `pnpm-workspace.yaml` stops pnpm skipping a pipeline as "not affected"; never remove it). Pass arguments only through `pnpm run pipeline <name> ...`.
- Every script converges when run twice or after a crash: guard creates, clean up on SIGINT and SIGTERM (`scripts/lib/cleanup.ts`), and never assume a fresh machine.
- Containers you start carry a label and an owner, and are removed when their owner dies, as `scripts/mcp-postgres.sh` does (CLK-67). Long-running services get a memory limit, except production: `db-prod` is left unchanged until the CLK-101 cutover (CLK-68), and `app-prod` gets a `mem_reservation` and a negative `oom_score_adj` but never a `mem_limit`, so production can't be killed by its own cap.
- Any local HTTP listener (MCP, preview, admin) binds 127.0.0.1 and rejects requests with a foreign `Host` or any `Origin` header (DNS rebinding). Its check script sends such a request and expects a refusal (CLK-67). One exception: `app-prod` is also published on `[::1]:3200` (CLK-181), because browsers dial `[::1]` first for `hourglass.localhost`; the host gate in `src/proxy.ts` refuses foreign Hosts there.
- Credentials never go in process arguments (`docker top` and `ps` show them). Pass them through the environment.
- Pass anything you print through `maskSecrets`, and never echo `.env*` contents.
- In bash, write `git -C "${dir:?}"`, because an empty path runs in the current checkout.
