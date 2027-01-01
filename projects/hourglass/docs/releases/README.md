# Releases

| Release | Type | Deployed | Tickets |
|---|---|---|---|
| [S1-R1](S1-R1.md) | normal | `30d2dd7` 2026-12-06 | 16 |
| [S2-R1](S2-R1.md) | normal | `e3083a6` 2026-12-06 | 8 |
| [S3-R1](S3-R1.md) | normal | `ea8efab` 2026-12-06 | 16 |

## For the runbook of the next release

For the release that carries CLK-377, 378, 379, 397 and 380 (all of them, in one release). Its release notes say:

> Reload every open Hourglass tab after the update. A tab opened before it can't save, start or stop anything until then. Everything you saved is safe, and a running timer keeps running. If you typed something and didn't save it, copy it before you reload.

For the first release that contains CLK-354 (not the 2026-12-29 one). Stop checks the request's origin against the app's settings, so `APP_URL` and `BETTER_AUTH_URL` must be the address people open, scheme included.

- On testing: QA opens the app at that address, starts a timer and presses Stop once (row D9 of [`../regression.md`](../regression.md)).
- On production: only compare the settings (row F4). Nobody presses Stop there.
- The command, with `<env>` as `test` or `prod`: `docker exec clockify-app-<env>-1 printenv APP_URL BETTER_AUTH_URL`. It prints those two values and no secret. Never `docker inspect` the whole environment.
