# catalog: verify-hourglass run with `pnpm hg` at CLK-34 `257c5e2`

- Date: 2026-12-06
- Build: `t/CLK-33-verify-hourglass-skill@e776ee4` (origin/dev merged: auth, team, clients, tags; no projects page, no timer bar), launched with `pnpm pipeline preview` at `http://127.0.0.1:3383`. `hg` is CLK-34 `257c5e2` (PR #16), copied into the worktree for this run only (dev has no `pnpm hg` yet), so the commands ran as `tsx scripts/hg.ts …`; they are shown as `pnpm -s hg …`.
- `HG_RUN=builder-clk33` from the sign-up on. `PERSONA_PASSWORD` wasn't set. Passwords are throwaway and shown as `$PW`.
- Cleanup: SIGINT to the preview's pipeline process, after which port 3383 was down. The run's session files were deleted, and this evidence was kept.
- Two captures were renamed after the run, in both the commands and the outputs, so they don't overwrite the Playwright run's files: `catalog-client-search-typed-no-match.aria.yml` and `catalog-client-archive-select-restored.aria.yml`.
- Commands are exact. Outputs are verbatim except that ARIA payloads and usage text are trimmed to a line count.

| # | Step | Exit | Result | Command |
|---|---|---|---|---|
| 1 | `client-add` | 0 | ok | `pnpm -s hg goto /clients --then fill --label 'New client name' --value 'Verify Client 1796535110' --then click --role button --name Add --then fill --label 'New client name' --value 'Other Client 1796535110' --then click --role button --name Add` |
| 2 | `client-search-typed` | 0 | ok | `pnpm -s hg goto /clients --then fill --label 'Search clients' --value Other --then snapshot --aria --path docs/pr-shots/verify/catalog/catalog-client-search-typed.aria.yml` |
| 3 | `client-search-none` | 0 | ok | `pnpm -s hg goto /clients --then fill --label 'Search clients' --value zzz --then snapshot --aria --path docs/pr-shots/verify/catalog/catalog-client-search-typed-no-match.aria.yml` |
| 4 | `client-archive` | 0 | ok | `pnpm -s hg goto /clients --then click --role button --name 'More actions for Verify Client 1796535110' --then click --role menuitem --name Archive --then select --label 'Filter clients by status' --option archived --then snapshot --aria --path docs/pr-shots/verify/catalog/catalog-client-archive-archived.aria.yml` |
| 5 | `client-restore` | 0 | ok | `pnpm -s hg click --role button --name 'More actions for Verify Client 1796535110' --then click --role menuitem --name Restore --then select --label 'Filter clients by status' --option active --then snapshot --aria --path docs/pr-shots/verify/catalog/catalog-client-archive-select-restored.aria.yml` |

Typed search and select-then-snapshot both show the new state in the same call: `catalog-client-search-typed.aria.yml` has only `Other Client <R>` at `?q=Other`, and `catalog-client-archive-archived.aria.yml` has the archived row at `?status=archived`. Both failed on `7c21884` (`RUN-hg.md`).

Outputs:

1. `client-add`

```json
{"ok": true, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3383/clients", "workspace": "Verify 1796535110", "customerWorkspace": false}, {"ok": true, "command": "fill", "filled": "element labelled \"New client name\"", "submitted": false, "url": "http://127.0.0.1:3383/clients", "workspace": "Verify 1796535110", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "button named \"Add\"", "url": "http://127.0.0.1:3383/clients", "workspace": "Verify 1796535110", "customerWorkspace": false}, {"ok": true, "command": "fill", "filled": "element labelled \"New client name\"", "submitted": false, "url": "http://127.0.0.1:3383/clients", "workspace": "Verify 1796535110", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "button named \"Add\"", "url": "http://127.0.0.1:3383/clients", "workspace": "Verify 1796535110", "customerWorkspace": false}]}
```

2. `client-search-typed`

```json
{"ok": true, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3383/clients", "workspace": "Verify 1796535110", "customerWorkspace": false}, {"ok": true, "command": "fill", "filled": "element labelled \"Search clients\"", "submitted": false, "url": "http://127.0.0.1:3383/clients?q=Other", "workspace": "Verify 1796535110", "customerWorkspace": false}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3383/clients?q=Other", "workspace": "Verify 1796535110", "customerWorkspace": false, "path": "docs/pr-shots/verify/catalog/catalog-client-search-typed.aria.yml", "lines": 52}]}
```

3. `client-search-none`

```json
{"ok": true, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3383/clients", "workspace": "Verify 1796535110", "customerWorkspace": false}, {"ok": true, "command": "fill", "filled": "element labelled \"Search clients\"", "submitted": false, "url": "http://127.0.0.1:3383/clients?q=zzz", "workspace": "Verify 1796535110", "customerWorkspace": false}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3383/clients?q=zzz", "workspace": "Verify 1796535110", "customerWorkspace": false, "path": "docs/pr-shots/verify/catalog/catalog-client-search-typed-no-match.aria.yml", "lines": 43}]}
```

4. `client-archive`

```json
{"ok": true, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3383/clients", "workspace": "Verify 1796535110", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "button named \"More actions for Verify Client 1796535110\"", "url": "http://127.0.0.1:3383/clients", "workspace": "Verify 1796535110", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "menuitem named \"Archive\"", "url": "http://127.0.0.1:3383/clients", "workspace": "Verify 1796535110", "customerWorkspace": false}, {"ok": true, "command": "select", "selected": "element labelled \"Filter clients by status\"", "values": ["archived"], "submitted": false, "url": "http://127.0.0.1:3383/clients?status=archived", "workspace": "Verify 1796535110", "customerWorkspace": false}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3383/clients?status=archived", "workspace": "Verify 1796535110", "customerWorkspace": false, "path": "docs/pr-shots/verify/catalog/catalog-client-archive-archived.aria.yml", "lines": 51}]}
```

5. `client-restore`

```json
{"ok": true, "steps": [{"ok": true, "command": "click", "clicked": "button named \"More actions for Verify Client 1796535110\"", "url": "http://127.0.0.1:3383/clients?status=archived", "workspace": "Verify 1796535110", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "menuitem named \"Restore\"", "url": "http://127.0.0.1:3383/clients?status=archived", "workspace": "Verify 1796535110", "customerWorkspace": false}, {"ok": true, "command": "select", "selected": "element labelled \"Filter clients by status\"", "values": ["active"], "submitted": false, "url": "http://127.0.0.1:3383/clients", "workspace": "Verify 1796535110", "customerWorkspace": false}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3383/clients", "workspace": "Verify 1796535110", "customerWorkspace": false, "path": "docs/pr-shots/verify/catalog/catalog-client-archive-select-restored.aria.yml", "lines": 57}]}
```
