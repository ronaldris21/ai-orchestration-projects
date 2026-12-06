---
paths: ["projects/hourglass/scripts/**", "projects/hourglass/infra/**"]
---
# Scripts and infra (Hourglass)
- Run named pipelines as `pnpm run pipeline <name>`. The bare `pnpm pipeline` can silently do nothing.
- Every script converges when run twice or after a crash: guard creates, clean up on SIGINT and SIGTERM (`scripts/lib/cleanup.ts`), and never assume a fresh machine.
- Containers you start carry a label and an owner, and are removed when their owner dies, as `scripts/mcp-postgres.sh` does (CLK-67). Long-running services get a memory limit.
- Pass anything you print through `maskSecrets`, and never echo `.env*` contents.
- In bash, write `git -C "${dir:?}"`, because an empty path runs in the current checkout.
