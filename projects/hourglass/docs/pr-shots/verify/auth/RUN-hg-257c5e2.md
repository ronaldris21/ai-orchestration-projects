# auth: verify-hourglass run with `pnpm hg` at CLK-34 `257c5e2`

- Date: 2026-12-06
- Build: `t/CLK-33-verify-hourglass-skill@e776ee4` (origin/dev merged: auth, team, clients, tags; no projects page, no timer bar), launched with `pnpm pipeline preview` at `http://127.0.0.1:3383`. `hg` is CLK-34 `257c5e2` (PR #16), copied into the worktree for this run only (dev has no `pnpm hg` yet), so the commands ran as `tsx scripts/hg.ts …`; they are shown as `pnpm -s hg …`.
- `HG_RUN=builder-clk33` from the sign-up on. `PERSONA_PASSWORD` wasn't set. Passwords are throwaway and shown as `$PW`.
- Cleanup: SIGINT to the preview's pipeline process, after which port 3383 was down. The run's session files were deleted, and this evidence was kept.
- Commands are exact. Outputs are verbatim except that ARIA payloads and usage text are trimmed to a line count.

| # | Step | Exit | Result | Command |
|---|---|---|---|---|
| 1 | `doctor` | 0 | ok | `pnpm -s hg doctor` |
| 2 | `norun-login` | 2 | refused: `login and writes need a session of your own: set HG_RUN (or --run) to your agent name` | `env -u HG_RUN pnpm -s hg login agency-owner` |
| 3 | `norun-write` | 2 | refused: `login and writes need a session of your own: set HG_RUN (or --run) to your agent name` | `env -u HG_RUN pnpm -s hg goto /signup --then click --role button --name 'Create account'` |
| 4 | `auth-signup` | 0 | ok | `pnpm -s hg goto /signup --then fill --label 'Your name' --value 'Verify Owner' --then fill --label Email --value verify+1796535110@sandbox.hourglass.test --then fill --label Password --value "$PW" --then fill --label 'Workspace name' --value 'Verify 1796535110' --then click --role button --name 'Create account'` |
| 5 | `host-refused` | 2 | refused: `--url host must be localhost, 127.0.0.1 or [::1], got example.com` | `pnpm -s hg doctor --url http://example.com:3100` |
| 6 | `prod-doctor` | 0 | ok | `pnpm -s hg doctor --url http://127.0.0.1:3200` |
| 7 | `prod-write` | 1 | refused: `production (:3200) is read-only for hg` | `pnpm -s hg goto /login --url http://127.0.0.1:3200 --session prodcheck --then click --role button --name 'Log in'` |

Covers the target and run-name rules. `norun-*` exit 2 before opening a browser. `prod-write` opened `/login` on :3200 read-only, and the guard refused the `Log in` click before it ran.

Outputs:

1. `doctor`

```json
{"ok": true, "command": "doctor", "url": "http://127.0.0.1:3383", "port": 3383, "portAllowed": true, "access": "write", "health": {"httpStatus": 200, "status": "ok", "env": "preview", "version": "e776ee4", "db": "ok"}, "personaPassword": {"name": "PERSONA_PASSWORD", "set": false, "source": null}}
```

2. `norun-login`

```json
{"ok": false, "error": "login and writes need a session of your own: set HG_RUN (or --run) to your agent name", "usage": "<22 lines>"}
```

3. `norun-write`

```json
{"ok": false, "error": "login and writes need a session of your own: set HG_RUN (or --run) to your agent name", "usage": "<22 lines>"}
```

4. `auth-signup`

```json
{"ok": true, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3383/signup", "workspace": null, "customerWorkspace": false}, {"ok": true, "command": "fill", "filled": "element labelled \"Your name\"", "submitted": false, "url": "http://127.0.0.1:3383/signup", "workspace": null, "customerWorkspace": false}, {"ok": true, "command": "fill", "filled": "element labelled \"Email\"", "submitted": false, "url": "http://127.0.0.1:3383/signup", "workspace": null, "customerWorkspace": false}, {"ok": true, "command": "fill", "filled": "element labelled \"Password\"", "submitted": false, "url": "http://127.0.0.1:3383/signup", "workspace": null, "customerWorkspace": false}, {"ok": true, "command": "fill", "filled": "element labelled \"Workspace name\"", "submitted": false, "url": "http://127.0.0.1:3383/signup", "workspace": null, "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "button named \"Create account\"", "url": "http://127.0.0.1:3383/tracker", "workspace": "Verify 1796535110", "customerWorkspace": false}]}
```

5. `host-refused`

```json
{"ok": false, "error": "--url host must be localhost, 127.0.0.1 or [::1], got example.com", "usage": "<22 lines>"}
```

6. `prod-doctor`

```json
{"ok": true, "command": "doctor", "url": "http://127.0.0.1:3200", "port": 3200, "portAllowed": true, "access": "read", "health": {"httpStatus": 200, "status": "ok", "env": "production", "version": "4e06f2db3b3d", "db": "ok"}, "personaPassword": {"name": "PERSONA_PASSWORD", "set": false, "source": null}}
```

7. `prod-write`

```json
{"ok": false, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3200/login", "workspace": null, "customerWorkspace": false}, {"ok": false, "command": "click", "error": "production (:3200) is read-only for hg", "url": "http://127.0.0.1:3200/login", "workspace": null}]}
```
