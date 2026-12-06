# hg run on the merged driver (CLK-34 on dev), build aa5a3b3

- Target: fresh preview, `http://127.0.0.1:3315` (`pnpm pipeline preview`, empty migrated database), `HG_RUN=builder-clk33`.
- Date: 2026-12-06. `$R` = `1796567276`; sign-up email `verify+1796567276@sandbox.hourglass.test`. The password is throwaway and never printed.
- Doctor: `{"ok": true, "command": "doctor", "url": "http://127.0.0.1:3315", "port": 3315, "portAllowed": true, "access": "write", "health": {"httpStatus": 200, "status": "ok", "env": "preview", "version": "aa5a3b3", "db": "ok"}, "personaPassword": {"name": "PERSONA_PASSWORD", "set": false, "source": null}}`
- Screenshots mask every input value in magenta (the driver does this on purpose), so the description text is proved by the ARIA files, not the PNGs.
- Every step returned `ok: true`. Preview stopped with SIGINT and the database dropped afterwards.

## Sign-up and the timer

### `goto /signup --then fill --label Your name --value Verify Owner --then fill --label Email --value verify+1796567276@sandbox.hourglass.test --then fill --label Password --value <throwaway> --then fill --label Workspace name --value Verify 1796567276 --then click --role button --name Create account`

```json
{"ok": true, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3315/signup", "workspace": null, "customerWorkspace": false}, {"ok": true, "command": "fill", "filled": "element labelled \"Your name\"", "submitted": false, "url": "http://127.0.0.1:3315/signup", "workspace": null, "customerWorkspace": false}, {"ok": true, "command": "fill", "filled": "element labelled \"Email\"", "submitted": false, "url": "http://127.0.0.1:3315/signup", "workspace": null, "customerWorkspace": false}, {"ok": true, "command": "fill", "filled": "element labelled \"Password\"", "submitted": false, "url": "http://127.0.0.1:3315/signup", "workspace": null, "customerWorkspace": false}, {"ok": true, "command": "fill", "filled": "element labelled \"Workspace name\"", "submitted": false, "url": "http://127.0.0.1:3315/signup", "workspace": null, "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "button named \"Create account\"", "url": "http://127.0.0.1:3315/tracker", "workspace": "Verify 1796567276", "customerWorkspace": false}]}
```

### `snapshot --aria --path docs/pr-shots/verify/timer/timer-signup-landing.aria.yml`

```json
{"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3315/tracker", "workspace": "Verify 1796567276", "customerWorkspace": false, "path": "docs/pr-shots/verify/timer/timer-signup-landing.aria.yml", "lines": 40}
```

### `timer state`

```json
{"ok": true, "command": "timer", "action": "state", "running": false, "description": "", "elapsed": "0:00:00", "url": "http://127.0.0.1:3315/tracker", "workspace": "Verify 1796567276", "customerWorkspace": false}
```

### `timer start --description Verify run 1796567276 --then screenshot --path docs/pr-shots/verify/timer/timer-start-running.png --then snapshot --aria --path docs/pr-shots/verify/timer/timer-start-running.aria.yml`

```json
{"ok": true, "steps": [{"ok": true, "command": "timer", "action": "start", "running": true, "description": "Verify run 1796567276", "elapsed": "0:00:00", "url": "http://127.0.0.1:3315/tracker", "workspace": "Verify 1796567276", "customerWorkspace": false}, {"ok": true, "command": "screenshot", "url": "http://127.0.0.1:3315/tracker", "workspace": "Verify 1796567276", "customerWorkspace": false, "path": "docs/pr-shots/verify/timer/timer-start-running.png", "masked": 1, "maskedText": 0}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3315/tracker", "workspace": "Verify 1796567276", "customerWorkspace": false, "path": "docs/pr-shots/verify/timer/timer-start-running.aria.yml", "lines": 41}]}
```

### `reload --then timer state --then screenshot --path docs/pr-shots/verify/timer/timer-reload-still-running.png --then snapshot --aria --path docs/pr-shots/verify/timer/timer-reload-still-running.aria.yml`

```json
{"ok": true, "steps": [{"ok": true, "command": "reload", "url": "http://127.0.0.1:3315/tracker", "workspace": "Verify 1796567276", "customerWorkspace": false}, {"ok": true, "command": "timer", "action": "state", "running": true, "description": "Verify run 1796567276", "elapsed": "0:00:06", "url": "http://127.0.0.1:3315/tracker", "workspace": "Verify 1796567276", "customerWorkspace": false}, {"ok": true, "command": "screenshot", "url": "http://127.0.0.1:3315/tracker", "workspace": "Verify 1796567276", "customerWorkspace": false, "path": "docs/pr-shots/verify/timer/timer-reload-still-running.png", "masked": 1, "maskedText": 0}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3315/tracker", "workspace": "Verify 1796567276", "customerWorkspace": false, "path": "docs/pr-shots/verify/timer/timer-reload-still-running.aria.yml", "lines": 41}]}
```

### `timer stop --then screenshot --path docs/pr-shots/verify/timer/timer-stop-after.png --then snapshot --aria --path docs/pr-shots/verify/timer/timer-stop-after.aria.yml`

```json
{"ok": true, "steps": [{"ok": true, "command": "timer", "action": "stop", "running": false, "description": "", "elapsed": "0:00:00", "url": "http://127.0.0.1:3315/tracker", "workspace": "Verify 1796567276", "customerWorkspace": false}, {"ok": true, "command": "screenshot", "url": "http://127.0.0.1:3315/tracker", "workspace": "Verify 1796567276", "customerWorkspace": false, "path": "docs/pr-shots/verify/timer/timer-stop-after.png", "masked": 1, "maskedText": 0}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3315/tracker", "workspace": "Verify 1796567276", "customerWorkspace": false, "path": "docs/pr-shots/verify/timer/timer-stop-after.aria.yml", "lines": 49}]}
```

### `timer state`

```json
{"ok": true, "command": "timer", "action": "state", "running": false, "description": "", "elapsed": "0:00:00", "url": "http://127.0.0.1:3315/tracker", "workspace": "Verify 1796567276", "customerWorkspace": false}
```
