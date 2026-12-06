# Raise the Docker Desktop VM memory (production database was one OOM kill away)

- **What:** raise Docker Desktop's VM memory from 7.75 GiB to at least 12 GiB.
- **Why you:** it is a Docker Desktop setting on your machine. The CLK-61 audit (finding A1) found db-dev OOM-killed at 2026-12-06 12:02 UTC on this VM, which also runs db-prod and app-prod. Compose memory limits (CLK-68) bound the damage, but they do not create memory.
- **Steps:** Docker Desktop → Settings → Resources → Memory → set 12 GB (more if the machine allows) → Apply & restart. All environments restart with their data volumes intact; check `pnpm pipeline status` afterwards.
- **How we'll know it's done:** `docker info --format '{{.MemTotal}}'` prints at least 12884901888, and `pnpm pipeline status` is healthy for all environments.
