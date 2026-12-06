# tags: verify-hourglass run with `pnpm hg` at CLK-34 `257c5e2`

- Date: 2026-12-06
- Build: `t/CLK-33-verify-hourglass-skill@e776ee4` (origin/dev merged: auth, team, clients, tags; no projects page, no timer bar), launched with `pnpm pipeline preview` at `http://127.0.0.1:3383`. `hg` is CLK-34 `257c5e2` (PR #16), copied into the worktree for this run only (dev has no `pnpm hg` yet), so the commands ran as `tsx scripts/hg.ts …`; they are shown as `pnpm -s hg …`.
- `HG_RUN=builder-clk33` from the sign-up on. `PERSONA_PASSWORD` wasn't set. Passwords are throwaway and shown as `$PW`.
- Cleanup: SIGINT to the preview's pipeline process, after which port 3383 was down. The run's session files were deleted, and this evidence was kept.
- Commands are exact. Outputs are verbatim except that ARIA payloads and usage text are trimmed to a line count.

| # | Step | Exit | Result | Command |
|---|---|---|---|---|
| 1 | `tags-add` | 0 | ok | `pnpm -s hg goto /tags --then fill --label 'New tag name' --value '  verify-1796535110 ' --submit --then screenshot --path docs/pr-shots/verify/tags/tags-add-after.png --then snapshot --aria --path docs/pr-shots/verify/tags/tags-add-after.aria.yml` |
| 2 | `tags-dup` | 0 | ok | `pnpm -s hg fill --label 'New tag name' --value VERIFY-1796535110 --submit --then snapshot --aria --path docs/pr-shots/verify/tags/tags-add-duplicate.aria.yml` |
| 3 | `tags-rename` | 0 | ok | `pnpm -s hg reload --then click --role button --name 'Rename verify-1796535110' --then fill --label 'Tag name' --value verify-1796535110-renamed --submit --then snapshot --aria --path docs/pr-shots/verify/tags/tags-rename-after.aria.yml` |
| 4 | `tags-search` | 0 | ok | `pnpm -s hg goto /tags --then fill --label 'Search tags' --value zzz --then snapshot --aria --path docs/pr-shots/verify/tags/tags-search-no-match.aria.yml` |
| 5 | `tags-archive` | 0 | ok | `pnpm -s hg goto /tags --then click --role button --name 'More actions for verify-1796535110-renamed' --then click --role menuitem --name Archive --then select --label 'Filter tags by status' --option archived --then snapshot --aria --path docs/pr-shots/verify/tags/tags-archive-archived.aria.yml` |
| 6 | `tags-restore` | 0 | ok | `pnpm -s hg click --role button --name 'More actions for verify-1796535110-renamed' --then click --role menuitem --name Restore --then select --label 'Filter tags by status' --option active --then snapshot --aria --path docs/pr-shots/verify/tags/tags-archive-restored.aria.yml` |

First run of `tags.md`. Every recipe passed as written, except `tags-member`, which needs an invited member and wasn't run.

Outputs:

1. `tags-add`

```json
{"ok": true, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3383/tags", "workspace": "Verify 1796535110", "customerWorkspace": false}, {"ok": true, "command": "fill", "filled": "element labelled \"New tag name\"", "submitted": true, "url": "http://127.0.0.1:3383/tags", "workspace": "Verify 1796535110", "customerWorkspace": false}, {"ok": true, "command": "screenshot", "url": "http://127.0.0.1:3383/tags", "workspace": "Verify 1796535110", "customerWorkspace": false, "path": "docs/pr-shots/verify/tags/tags-add-after.png"}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3383/tags", "workspace": "Verify 1796535110", "customerWorkspace": false, "path": "docs/pr-shots/verify/tags/tags-add-after.aria.yml", "lines": 52}]}
```

2. `tags-dup`

```json
{"ok": true, "steps": [{"ok": true, "command": "fill", "filled": "element labelled \"New tag name\"", "submitted": true, "url": "http://127.0.0.1:3383/tags", "workspace": "Verify 1796535110", "customerWorkspace": false}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3383/tags", "workspace": "Verify 1796535110", "customerWorkspace": false, "path": "docs/pr-shots/verify/tags/tags-add-duplicate.aria.yml", "lines": 54}]}
```

3. `tags-rename`

```json
{"ok": true, "steps": [{"ok": true, "command": "reload", "url": "http://127.0.0.1:3383/tags", "workspace": "Verify 1796535110", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "button named \"Rename verify-1796535110\"", "url": "http://127.0.0.1:3383/tags", "workspace": "Verify 1796535110", "customerWorkspace": false}, {"ok": true, "command": "fill", "filled": "element labelled \"Tag name\"", "submitted": true, "url": "http://127.0.0.1:3383/tags", "workspace": "Verify 1796535110", "customerWorkspace": false}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3383/tags", "workspace": "Verify 1796535110", "customerWorkspace": false, "path": "docs/pr-shots/verify/tags/tags-rename-after.aria.yml", "lines": 52}]}
```

4. `tags-search`

```json
{"ok": true, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3383/tags", "workspace": "Verify 1796535110", "customerWorkspace": false}, {"ok": true, "command": "fill", "filled": "element labelled \"Search tags\"", "submitted": false, "url": "http://127.0.0.1:3383/tags?q=zzz", "workspace": "Verify 1796535110", "customerWorkspace": false}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3383/tags?q=zzz", "workspace": "Verify 1796535110", "customerWorkspace": false, "path": "docs/pr-shots/verify/tags/tags-search-no-match.aria.yml", "lines": 43}]}
```

5. `tags-archive`

```json
{"ok": true, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3383/tags", "workspace": "Verify 1796535110", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "button named \"More actions for verify-1796535110-renamed\"", "url": "http://127.0.0.1:3383/tags", "workspace": "Verify 1796535110", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "menuitem named \"Archive\"", "url": "http://127.0.0.1:3383/tags", "workspace": "Verify 1796535110", "customerWorkspace": false}, {"ok": true, "command": "select", "selected": "element labelled \"Filter tags by status\"", "values": ["archived"], "submitted": false, "url": "http://127.0.0.1:3383/tags?status=archived", "workspace": "Verify 1796535110", "customerWorkspace": false}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3383/tags?status=archived", "workspace": "Verify 1796535110", "customerWorkspace": false, "path": "docs/pr-shots/verify/tags/tags-archive-archived.aria.yml", "lines": 51}]}
```

6. `tags-restore`

```json
{"ok": true, "steps": [{"ok": true, "command": "click", "clicked": "button named \"More actions for verify-1796535110-renamed\"", "url": "http://127.0.0.1:3383/tags?status=archived", "workspace": "Verify 1796535110", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "menuitem named \"Restore\"", "url": "http://127.0.0.1:3383/tags?status=archived", "workspace": "Verify 1796535110", "customerWorkspace": false}, {"ok": true, "command": "select", "selected": "element labelled \"Filter tags by status\"", "values": ["active"], "submitted": false, "url": "http://127.0.0.1:3383/tags", "workspace": "Verify 1796535110", "customerWorkspace": false}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3383/tags", "workspace": "Verify 1796535110", "customerWorkspace": false, "path": "docs/pr-shots/verify/tags/tags-archive-restored.aria.yml", "lines": 52}]}
```
