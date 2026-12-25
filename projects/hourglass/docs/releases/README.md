# Releases

| Release | Type | Deployed | Tickets |
|---|---|---|---|
| [S1-R1](S1-R1.md) | normal | `30d2dd7` 2026-12-06 | 16 |
| [S2-R1](S2-R1.md) | normal | `e3083a6` 2026-12-06 | 8 |
| [S3-R1](S3-R1.md) | normal | `ea8efab` 2026-12-06 | 16 |

## For the runbook of the next release

For the first release that contains CLK-354 (not the 2026-12-29 one). Stop answers only at the origin the app is configured with, so `APP_URL` and `BETTER_AUTH_URL` are the address people open, scheme included.

- On testing: QA opens the app at that address, starts a timer and presses Stop once (row D9 of [`../regression.md`](../regression.md)).
- On production: only compare the settings (row F4). Nobody presses Stop there.
- The command, with `<env>` as `test` or `prod`: `docker exec clockify-app-<env>-1 printenv APP_URL BETTER_AUTH_URL`. It prints those two values and no secret. Never `docker inspect` the whole environment.
