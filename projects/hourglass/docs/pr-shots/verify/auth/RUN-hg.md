# auth: verify-hourglass run with the real `pnpm hg` (CLK-33)

- Date: 2026-12-06
- Build: a local throwaway merge, never pushed, of `t/CLK-11-projects-page@383b485` (auth, team, clients, projects) and `t/CLK-34-hg-driver-cli@7c21884` (`pnpm hg`, frozen interface). Launched with `pnpm pipeline preview` at `http://127.0.0.1:3394` (`HG_URL`).
- Doctor: `pnpm -s hg doctor` → `ok: true`, `env: preview`, `db: ok`, port allowed. `PERSONA_PASSWORD` wasn't set, so persona `login` wasn't exercised.
- Users: fresh sandbox sign-ups (`verify+<R>@`, `probe+<R>@`, `guard+<R>@sandbox.hourglass.test`) with throwaway passwords, shown as `$PW`. Invite tokens are masked as `/invite/<token>`.
- Cleanup: `kill -INT <preview pid>`, after which port 3394 was down. The run's `hg` session files were deleted, and this evidence was kept.
- Commands and outputs below are verbatim, except that ARIA payloads are trimmed to a line count.

| # | Sub-feature | Result | Command |
|---|---|---|---|
| 1 | `doctor` | ok | `pnpm -s hg doctor` |
| 2 | `auth-gate` | ok | `pnpm -s hg goto /team --then snapshot --aria --path docs/pr-shots/verify/auth/auth-gate-hg.aria.yml` |
| 3 | `auth-signup` | ok | `pnpm -s hg goto /signup --then fill --label Your\ name --value Verify\ Owner --then fill --label Email --value verify+1796533953@sandbox.hourglass.test --then fill --label Password --value $PW --then fill --label Workspace\ name --value Verify\ 1796533953 --then click --role button --name Create\ account --then screenshot --path docs/pr-shots/verify/auth/auth-signup-hg-after.png` |
| 4 | `auth-logout` | ok | `pnpm -s hg click --label Account\ menu --then click --role menuitem --name Log\ out --then snapshot --aria --path docs/pr-shots/verify/auth/auth-logout-hg-after.aria.yml` |
| 5 | `auth-login-error` | ok | `pnpm -s hg goto /login --then fill --label Email --value verify+1796533953@sandbox.hourglass.test --then fill --label Password --value wrong-password-1 --then click --role button --name Log\ in --then snapshot --aria --path docs/pr-shots/verify/auth/auth-login-error-hg.aria.yml` |
| 6 | `auth-login` | ok | `pnpm -s hg goto /team --then fill --label Email --value verify+1796533953@sandbox.hourglass.test --then fill --label Password --value $PW --then click --role button --name Log\ in --then screenshot --path docs/pr-shots/verify/auth/auth-login-hg-returns-to-next.png` |
| 7 | `auth-profile` | ok | `pnpm -s hg click --label Account\ menu --then click --role menuitem --name Profile --then fill --label Name --value Verify\ Owner\ R --then select --label Time\ zone --option America/Chicago --then click --role button --name Save\ changes --then snapshot --aria --path docs/pr-shots/verify/auth/auth-profile-hg-saved.aria.yml` |
| 8 | `auth-profile` | ok | `pnpm -s hg reload --then snapshot --aria --path docs/pr-shots/verify/auth/auth-profile-hg-reloaded.aria.yml` |

Outputs:

1. `doctor` (exit 0)

```json
{"ok": true, "command": "doctor", "url": "http://127.0.0.1:3394", "port": 3394, "portAllowed": true, "health": {"httpStatus": 200, "status": "ok", "env": "preview", "version": "6a0514b", "db": "ok"}, "personaPassword": {"name": "PERSONA_PASSWORD", "set": false, "source": null}}
```

2. `auth-gate` (exit 0)

```json
{"ok": true, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3394/login?next=%2Fteam", "workspace": null, "customerWorkspace": false}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3394/login?next=%2Fteam", "workspace": null, "customerWorkspace": false, "path": "docs/pr-shots/verify/auth/auth-gate-hg.aria.yml", "lines": 12}]}
```

3. `auth-signup` (exit 0)

```json
{"ok": true, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3394/signup", "workspace": null, "customerWorkspace": false}, {"ok": true, "command": "fill", "filled": "element labelled \"Your name\"", "submitted": false, "url": "http://127.0.0.1:3394/signup", "workspace": null, "customerWorkspace": false}, {"ok": true, "command": "fill", "filled": "element labelled \"Email\"", "submitted": false, "url": "http://127.0.0.1:3394/signup", "workspace": null, "customerWorkspace": false}, {"ok": true, "command": "fill", "filled": "element labelled \"Password\"", "submitted": false, "url": "http://127.0.0.1:3394/signup", "workspace": null, "customerWorkspace": false}, {"ok": true, "command": "fill", "filled": "element labelled \"Workspace name\"", "submitted": false, "url": "http://127.0.0.1:3394/signup", "workspace": null, "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "button named \"Create account\"", "url": "http://127.0.0.1:3394/signup", "workspace": null, "customerWorkspace": false}, {"ok": true, "command": "screenshot", "url": "http://127.0.0.1:3394/tracker", "workspace": "Verify 1796533953", "customerWorkspace": false, "path": "docs/pr-shots/verify/auth/auth-signup-hg-after.png"}]}
```

4. `auth-logout` (exit 0)

```json
{"ok": true, "steps": [{"ok": true, "command": "click", "clicked": "element labelled \"Account menu\"", "url": "http://127.0.0.1:3394/tracker", "workspace": "Verify 1796533953", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "menuitem named \"Log out\"", "url": "http://127.0.0.1:3394/login", "workspace": null, "customerWorkspace": false}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3394/login", "workspace": null, "customerWorkspace": false, "path": "docs/pr-shots/verify/auth/auth-logout-hg-after.aria.yml", "lines": 12}]}
```

5. `auth-login-error` (exit 0)

```json
{"ok": true, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3394/login", "workspace": null, "customerWorkspace": false}, {"ok": true, "command": "fill", "filled": "element labelled \"Email\"", "submitted": false, "url": "http://127.0.0.1:3394/login", "workspace": null, "customerWorkspace": false}, {"ok": true, "command": "fill", "filled": "element labelled \"Password\"", "submitted": false, "url": "http://127.0.0.1:3394/login", "workspace": null, "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "button named \"Log in\"", "url": "http://127.0.0.1:3394/login", "workspace": null, "customerWorkspace": false}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3394/login", "workspace": null, "customerWorkspace": false, "path": "docs/pr-shots/verify/auth/auth-login-error-hg.aria.yml", "lines": 13}]}
```

6. `auth-login` (exit 0)

```json
{"ok": true, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3394/login?next=%2Fteam", "workspace": null, "customerWorkspace": false}, {"ok": true, "command": "fill", "filled": "element labelled \"Email\"", "submitted": false, "url": "http://127.0.0.1:3394/login?next=%2Fteam", "workspace": null, "customerWorkspace": false}, {"ok": true, "command": "fill", "filled": "element labelled \"Password\"", "submitted": false, "url": "http://127.0.0.1:3394/login?next=%2Fteam", "workspace": null, "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "button named \"Log in\"", "url": "http://127.0.0.1:3394/team", "workspace": "Verify 1796533953", "customerWorkspace": false}, {"ok": true, "command": "screenshot", "url": "http://127.0.0.1:3394/team", "workspace": "Verify 1796533953", "customerWorkspace": false, "path": "docs/pr-shots/verify/auth/auth-login-hg-returns-to-next.png"}]}
```

7. `auth-profile` (exit 0)

```json
{"ok": true, "steps": [{"ok": true, "command": "click", "clicked": "element labelled \"Account menu\"", "url": "http://127.0.0.1:3394/team", "workspace": "Verify 1796533953", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "menuitem named \"Profile\"", "url": "http://127.0.0.1:3394/profile", "workspace": "Verify 1796533953", "customerWorkspace": false}, {"ok": true, "command": "fill", "filled": "element labelled \"Name\"", "submitted": false, "url": "http://127.0.0.1:3394/profile", "workspace": "Verify 1796533953", "customerWorkspace": false}, {"ok": true, "command": "select", "selected": "element labelled \"Time zone\"", "values": ["America/Chicago"], "submitted": false, "url": "http://127.0.0.1:3394/profile", "workspace": "Verify 1796533953", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "button named \"Save changes\"", "url": "http://127.0.0.1:3394/profile", "workspace": "Verify 1796533953", "customerWorkspace": false}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3394/profile", "workspace": "Verify 1796533953", "customerWorkspace": false, "path": "docs/pr-shots/verify/auth/auth-profile-hg-saved.aria.yml", "lines": 464}]}
```

8. `auth-profile` (exit 0)

```json
{"ok": true, "steps": [{"ok": true, "command": "reload", "url": "http://127.0.0.1:3394/profile", "workspace": "Verify 1796533953", "customerWorkspace": false}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3394/profile", "workspace": "Verify 1796533953", "customerWorkspace": false, "path": "docs/pr-shots/verify/auth/auth-profile-hg-reloaded.aria.yml", "lines": 457}]}
```
