# Raise the Docker Desktop VM memory (production database was one OOM kill away)

- **Status (2026-12-07 05:16 UTC): superseded, don't do this.** CLK-101's plan review found this Mac already swapping heavily (about 7.9 of 9 GB swap used) with Docker Desktop at 7.75 GB. The CLK-101 owner file (`20261206-1825-prod-docker-daemon-cutover.md`, Phase 1 step 0, updated 2026-12-09) now asks you to **lower** Docker Desktop to 6 GB or less, only for the Phase 1 sitting and from Phase 2 on, to make room for production's own 4 GB VM. The CLK-101 installer refuses to run above 6 GB. The orchestrator moves this file to `done/` as superseded once Phase 1 step 0 is done.
- **Previous status (2026-12-06 18:40 UTC):** optional.
- **What:** raise Docker Desktop's VM memory from 7.75 GiB to at least 12 GiB.
- **Why you:** it is a Docker Desktop setting on your machine. The CLK-61 audit (finding A1) found db-dev OOM-killed at 2026-12-06 12:02 UTC on this VM, which also runs db-prod and app-prod. Compose memory limits (CLK-68) bound the damage, but they do not create memory.
- **Steps:** Docker Desktop → Settings → Resources → Memory → set 12 GB (more if the machine allows) → Apply & restart. All environments restart with their data volumes intact; check `pnpm pipeline status` afterwards.
- **How we'll know it's done:** `docker info --format '{{.MemTotal}}'` prints at least 12884901888, and `pnpm pipeline status` is healthy for all environments.
