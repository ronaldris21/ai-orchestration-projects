# auth: verify-hourglass dry run (CLK-33)

- Date: 2026-12-05
- Target: preview `http://127.0.0.1:3342`, started with `pnpm pipeline preview` from `t/CLK-11-projects-page` at `383b485`. That branch includes CLK-3 (auth, team) and CLK-5 (clients).
- Doctor: `pnpm hg` isn't merged yet (CLK-34), so the stand-in ran: `curl -s $HG_TARGET/api/health` → `{"status":"ok","env":"preview","version":"383b485","db":"ok"}` (HTTP 200).
- Driver: plain Playwright (headless Chromium, 1440×800), following `features/auth.md` step by step. `hg` wasn't available. ARIA snapshots are Playwright's YAML (`.aria.yml`), not `hg snapshot --aria` JSON.
- User: a fresh sandbox owner `verify+mxbdg1ar@sandbox.hourglass.test` in workspace `Verify mxbdg1ar`, with a throwaway password that was never printed. The preview's database was dropped at cleanup.
- Cleanup: `kill -INT <preview pid>`. Port 3342 stopped answering, and `preview_1796533051010_a9ef01` no longer exists on db-test. This evidence was kept.

| # | Sub-feature | Step | User action | Result | Files |
|---|---|---|---|---|---|
| 1 | `auth-gate` | signed-out-team | open /team signed out | ok (176 ms) | `auth-gate-signed-out-team.png`, `auth-gate-signed-out-team.aria.yml` |
| 2 | `auth-signup` | after | sign up a fresh sandbox owner | ok (419 ms) | `auth-signup-after.png`, `auth-signup-after.aria.yml` |
| 3 | `auth-logout` | after | Account menu > Log out | ok (181 ms) | `auth-logout-after.png`, `auth-logout-after.aria.yml` |
| 4 | `auth-login-error` | wrong-password | log in with a wrong password | ok (261 ms) | `auth-login-error-wrong-password.png`, `auth-login-error-wrong-password.aria.yml` |
| 5 | `auth-login-error` | unknown-email | log in with an unknown email | ok (329 ms) | `auth-login-error-unknown-email.png`, `auth-login-error-unknown-email.aria.yml` |
| 6 | `auth-login` | returns-to-next | open /team, log in, land on /team | ok (360 ms) | `auth-login-returns-to-next.png`, `auth-login-returns-to-next.aria.yml` |

Step results, as JSON:

```json
[
 {
  "feature": "auth",
  "id": "auth-gate",
  "step": "signed-out-team",
  "action": "open /team signed out",
  "ok": true,
  "url": "http://127.0.0.1:3342/login?next=%2Fteam",
  "detail": null,
  "ms": 176
 },
 {
  "feature": "auth",
  "id": "auth-signup",
  "step": "after",
  "action": "sign up a fresh sandbox owner",
  "ok": true,
  "url": "http://127.0.0.1:3342/tracker",
  "detail": {
   "email": "verify+mxbdg1ar@sandbox.hourglass.test",
   "workspace": "Verify mxbdg1ar"
  },
  "ms": 419
 },
 {
  "feature": "auth",
  "id": "auth-logout",
  "step": "after",
  "action": "Account menu > Log out",
  "ok": true,
  "url": "http://127.0.0.1:3342/login",
  "detail": {
   "accountMenuMatchesRoleButton": false
  },
  "ms": 181
 },
 {
  "feature": "auth",
  "id": "auth-login-error",
  "step": "wrong-password",
  "action": "log in with a wrong password",
  "ok": true,
  "url": "http://127.0.0.1:3342/login",
  "detail": null,
  "ms": 261
 },
 {
  "feature": "auth",
  "id": "auth-login-error",
  "step": "unknown-email",
  "action": "log in with an unknown email",
  "ok": true,
  "url": "http://127.0.0.1:3342/login",
  "detail": null,
  "ms": 329
 },
 {
  "feature": "auth",
  "id": "auth-login",
  "step": "returns-to-next",
  "action": "open /team, log in, land on /team",
  "ok": true,
  "url": "http://127.0.0.1:3342/team",
  "detail": null,
  "ms": 360
 }
]
```

Findings fed back into `features/auth.md`:

- `Account menu` is a `<details>` disclosure. In the accessibility tree it's a `group` named by the avatar's initials, not a button. `getByRole('button', {name: 'Account menu'})` matches nothing. `getByLabel('Account menu')` works. `hg click --role` can't reach it yet.
