---
paths: ["scripts/**", "infra/**"]
---
<!-- Yours: the names of your helpers for cleaning up and for masking secrets. -->
# Scripts and infra
- `ciStages` and the pipeline script decide what a green CI means. They change in a ticket of their own, never to get another one green.
- Every script converges when run twice or after a crash: guard creates, clean up on SIGINT and SIGTERM, and never assume a fresh machine.
- Background services you start carry a label and an owner, and are removed when their owner dies. Long-running ones get a memory limit, except production, which must not be killed by its own cap.
- Any local HTTP listener (MCP, preview, admin) binds 127.0.0.1 and rejects requests with a foreign `Host` or any `Origin` header (DNS rebinding). Its check script sends such a request and expects a refusal.
- Credentials never go in process arguments (`ps` shows them). Pass them through the environment.
- Mask secrets in everything you print, and never echo `.env*` contents.
- In bash, write `git -C "${dir:?}"`, because an empty path runs in the current checkout.
