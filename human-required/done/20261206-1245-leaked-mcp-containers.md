# Stop the leaked postgres-mcp containers (sev 1: they starve db-prod of memory)

- **What:** about 60 `crystaldba/postgres-mcp` containers have leaked from finished agent sessions. Together they use about 3.4 GiB of the Docker VM's 7.75 GiB, next to db-prod. During the CLK-61 audit, db-dev was killed for lack of memory once (12:02 UTC).
- **Why you:** auto mode blocks agents from stopping many containers at once. The launcher fix (CLK-67, PR #40) stops new leaks, but it cannot recognize these old containers because they carry no label.
- **Steps:** in a terminal, stop every postgres-mcp container older than an hour. Live sessions reconnect their DB tools on the next launch.
  ```bash
  docker ps --filter ancestor=crystaldba/postgres-mcp --format '{{.ID}} {{.RunningFor}}' | grep -E 'hour' | awk '{print $1}' | xargs docker stop -t 3
  ```
- **How we'll know it's done:** `docker ps --filter ancestor=crystaldba/postgres-mcp -q | wc -l` prints a small number (3 per live session), and `docker stats --no-stream` shows well under 3 GiB used.
