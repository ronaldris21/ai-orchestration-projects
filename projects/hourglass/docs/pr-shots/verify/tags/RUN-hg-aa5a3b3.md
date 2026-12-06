# hg run on the merged driver (CLK-34 on dev), build aa5a3b3

- Target: fresh preview, `http://127.0.0.1:3315` (`pnpm pipeline preview`, empty migrated database), `HG_RUN=builder-clk33`.
- Date: 2026-12-06. `$R` = `1796567276`; sign-up email `verify+1796567276@sandbox.hourglass.test`. The password is throwaway and never printed.
- Doctor: `{"ok": true, "command": "doctor", "url": "http://127.0.0.1:3315", "port": 3315, "portAllowed": true, "access": "write", "health": {"httpStatus": 200, "status": "ok", "env": "preview", "version": "aa5a3b3", "db": "ok"}, "personaPassword": {"name": "PERSONA_PASSWORD", "set": false, "source": null}}`
- Screenshots mask every input value in magenta (the driver does this on purpose), so the description text is proved by the ARIA files, not the PNGs.
- Every step returned `ok: true`. Preview stopped with SIGINT and the database dropped afterwards.

## Tags

Same run and session as the timer, so the workspace is `Verify 1796567276`.

### `goto /tags --then fill --label New tag name --value   verify-1796567276  --submit --then screenshot --path docs/pr-shots/verify/tags/tags-add-after.png --then snapshot --aria --path docs/pr-shots/verify/tags/tags-add-after.aria.yml`

```json
{"ok": true, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3315/tags", "workspace": "Verify 1796567276", "customerWorkspace": false}, {"ok": true, "command": "fill", "filled": "element labelled \"New tag name\"", "submitted": true, "url": "http://127.0.0.1:3315/tags", "workspace": "Verify 1796567276", "customerWorkspace": false}, {"ok": true, "command": "screenshot", "url": "http://127.0.0.1:3315/tags", "workspace": "Verify 1796567276", "customerWorkspace": false, "path": "docs/pr-shots/verify/tags/tags-add-after.png", "masked": 3, "maskedText": 0}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3315/tags", "workspace": "Verify 1796567276", "customerWorkspace": false, "path": "docs/pr-shots/verify/tags/tags-add-after.aria.yml", "lines": 53}]}
```

### `reload --then screenshot --path docs/pr-shots/verify/tags/tags-add-reloaded.png --then snapshot --aria --path docs/pr-shots/verify/tags/tags-add-reloaded.aria.yml`

```json
{"ok": true, "steps": [{"ok": true, "command": "reload", "url": "http://127.0.0.1:3315/tags", "workspace": "Verify 1796567276", "customerWorkspace": false}, {"ok": true, "command": "screenshot", "url": "http://127.0.0.1:3315/tags", "workspace": "Verify 1796567276", "customerWorkspace": false, "path": "docs/pr-shots/verify/tags/tags-add-reloaded.png", "masked": 3, "maskedText": 0}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3315/tags", "workspace": "Verify 1796567276", "customerWorkspace": false, "path": "docs/pr-shots/verify/tags/tags-add-reloaded.aria.yml", "lines": 53}]}
```

### `fill --label New tag name --value VERIFY-1796567276 --submit --then screenshot --path docs/pr-shots/verify/tags/tags-add-duplicate.png --then snapshot --aria --path docs/pr-shots/verify/tags/tags-add-duplicate.aria.yml`

```json
{"ok": true, "steps": [{"ok": true, "command": "fill", "filled": "element labelled \"New tag name\"", "submitted": true, "url": "http://127.0.0.1:3315/tags", "workspace": "Verify 1796567276", "customerWorkspace": false}, {"ok": true, "command": "screenshot", "url": "http://127.0.0.1:3315/tags", "workspace": "Verify 1796567276", "customerWorkspace": false, "path": "docs/pr-shots/verify/tags/tags-add-duplicate.png", "masked": 3, "maskedText": 0}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3315/tags", "workspace": "Verify 1796567276", "customerWorkspace": false, "path": "docs/pr-shots/verify/tags/tags-add-duplicate.aria.yml", "lines": 55}]}
```

### `goto /tags --then fill --label Search tags --value zzz --then screenshot --path docs/pr-shots/verify/tags/tags-search-no-match.png --then snapshot --aria --path docs/pr-shots/verify/tags/tags-search-no-match.aria.yml`

```json
{"ok": true, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3315/tags", "workspace": "Verify 1796567276", "customerWorkspace": false}, {"ok": true, "command": "fill", "filled": "element labelled \"Search tags\"", "submitted": false, "url": "http://127.0.0.1:3315/tags?q=zzz", "workspace": "Verify 1796567276", "customerWorkspace": false}, {"ok": true, "command": "screenshot", "url": "http://127.0.0.1:3315/tags?q=zzz", "workspace": "Verify 1796567276", "customerWorkspace": false, "path": "docs/pr-shots/verify/tags/tags-search-no-match.png", "masked": 3, "maskedText": 0}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3315/tags?q=zzz", "workspace": "Verify 1796567276", "customerWorkspace": false, "path": "docs/pr-shots/verify/tags/tags-search-no-match.aria.yml", "lines": 44}]}
```

### `goto /tags --then fill --label Search tags --value verify-1796567276 --then screenshot --path docs/pr-shots/verify/tags/tags-search-match.png --then snapshot --aria --path docs/pr-shots/verify/tags/tags-search-match.aria.yml`

```json
{"ok": true, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3315/tags", "workspace": "Verify 1796567276", "customerWorkspace": false}, {"ok": true, "command": "fill", "filled": "element labelled \"Search tags\"", "submitted": false, "url": "http://127.0.0.1:3315/tags", "workspace": "Verify 1796567276", "customerWorkspace": false}, {"ok": true, "command": "screenshot", "url": "http://127.0.0.1:3315/tags?q=verify-1796567276", "workspace": "Verify 1796567276", "customerWorkspace": false, "path": "docs/pr-shots/verify/tags/tags-search-match.png", "masked": 3, "maskedText": 0}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3315/tags?q=verify-1796567276", "workspace": "Verify 1796567276", "customerWorkspace": false, "path": "docs/pr-shots/verify/tags/tags-search-match.aria.yml", "lines": 53}]}
```
