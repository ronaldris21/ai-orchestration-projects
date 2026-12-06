# catalog: verify-hourglass run with the real `pnpm hg` (CLK-33)

- Date: 2026-12-06
- Build: a local throwaway merge, never pushed, of `t/CLK-11-projects-page@383b485` (auth, team, clients, projects) and `t/CLK-34-hg-driver-cli@7c21884` (`pnpm hg`, frozen interface). Launched with `pnpm pipeline preview` at `http://127.0.0.1:3394` (`HG_URL`).
- Doctor: `pnpm -s hg doctor` → `ok: true`, `env: preview`, `db: ok`, port allowed. `PERSONA_PASSWORD` wasn't set, so persona `login` wasn't exercised.
- Users: fresh sandbox sign-ups (`verify+<R>@`, `probe+<R>@`, `guard+<R>@sandbox.hourglass.test`) with throwaway passwords, shown as `$PW`. Invite tokens are masked as `/invite/<token>`.
- Cleanup: `kill -INT <preview pid>`, after which port 3394 was down. The run's `hg` session files were deleted, and this evidence was kept.
- Commands and outputs below are verbatim, except that ARIA payloads are trimmed to a line count.

| # | Sub-feature | Result | Command |
|---|---|---|---|
| 1 | `catalog-client-add` | ok | `pnpm -s hg goto /clients --then fill --label New\ client\ name --value Verify\ Client\ 1796533953 --then click --role button --name Add --then screenshot --path docs/pr-shots/verify/catalog/catalog-client-add-hg-after.png --then snapshot --aria --path docs/pr-shots/verify/catalog/catalog-client-add-hg-after.aria.yml` |
| 2 | `catalog-client-add` | ok | `pnpm -s hg fill --label New\ client\ name --value VERIFY\ CLIENT\ 1796533953 --then click --role button --name Add --then snapshot --aria --path docs/pr-shots/verify/catalog/catalog-client-add-hg-duplicate.aria.yml` |
| 3 | `catalog-client-rename` | ok | `pnpm -s hg reload --then click --role button --name Rename\ Verify\ Client\ 1796533953 --then fill --label Client\ name --value Verify\ Client\ 1796533953\ Renamed --then click --role button --name Save\ name --then snapshot --aria --path docs/pr-shots/verify/catalog/catalog-client-rename-hg-after.aria.yml` |
| 4 | `catalog-client-search` | ran, but the capture was stale (see notes) | `pnpm -s hg fill --label Search\ clients --value zzz --then snapshot --aria --path docs/pr-shots/verify/catalog/catalog-client-search-hg-no-match.aria.yml` |
| 5 | `catalog-client-archive` | ran, but the capture was stale (see notes) | `pnpm -s hg goto /clients --then click --role button --name More\ actions\ for\ Verify\ Client\ 1796533953\ Renamed --then click --role menuitem --name Archive --then select --label Filter\ clients\ by\ status --option archived --then snapshot --aria --path docs/pr-shots/verify/catalog/catalog-client-archive-hg-archived-view.aria.yml` |
| 6 | `catalog-client-archive` | failed: its precondition failed earlier in the first pass (see notes); passed on the rerun | `pnpm -s hg click --role button --name More\ actions\ for\ Verify\ Client\ 1796533953\ Renamed --then click --role menuitem --name Restore --then select --label Filter\ clients\ by\ status --option active --then snapshot --aria --path docs/pr-shots/verify/catalog/catalog-client-archive-hg-restored.aria.yml` |
| 7 | `catalog-project-create` | ok | `pnpm -s hg goto /projects --then click --role button --name Create\ project --then click --role button --name Create --then snapshot --aria --path docs/pr-shots/verify/catalog/catalog-project-create-hg-empty-name.aria.yml` |
| 8 | `catalog-project-create` | ok | `pnpm -s hg goto /projects --then click --role button --name Create\ project --then fill --label Project\ name --value Verify\ Project\ 1796533953 --then select --label Client --option +\ Create\ client --then fill --label New\ client\ name --value Inline\ Client\ 1796533953 --then click --role button --name Add\ client --then click --role radio --name Green --then click --role button --name Create --then screenshot --path docs/pr-shots/verify/catalog/catalog-project-create-hg-after.png --then snapshot --aria --path docs/pr-shots/verify/catalog/catalog-project-create-hg-after.aria.yml` |
| 9 | `catalog-project-edit` | ok | `pnpm -s hg click --role button --name Edit\ Verify\ Project\ 1796533953 --then click --role radio --name Purple --then click --role button --name Save --then screenshot --path docs/pr-shots/verify/catalog/catalog-project-edit-hg-after.png` |
| 10 | `catalog-project-search` | ran, but the capture was stale (see notes) | `pnpm -s hg fill --label Search\ projects --value nothing-like-this --then snapshot --aria --path docs/pr-shots/verify/catalog/catalog-project-search-hg-no-match.aria.yml` |
| 11 | `catalog-project-archive` | ok | `pnpm -s hg goto /projects --then click --role button --name More\ actions\ for\ Verify\ Project\ 1796533953 --then click --role menuitem --name Archive --then select --label Filter\ projects\ by\ status --option archived --then click --role button --name More\ actions\ for\ Verify\ Project\ 1796533953 --then click --role menuitem --name Restore --then select --label Filter\ projects\ by\ status --option active --then snapshot --aria --path docs/pr-shots/verify/catalog/catalog-project-archive-hg-restored.aria.yml` |
| 12 | `catalog-client-delete` | failed: its precondition failed earlier in the first pass (see notes); passed on the rerun | `pnpm -s hg goto /clients --then click --role button --name More\ actions\ for\ Verify\ Client\ 1796533953\ Renamed --then click --role menuitem --name Archive --then select --label Filter\ clients\ by\ status --option archived --then click --role button --name More\ actions\ for\ Verify\ Client\ 1796533953\ Renamed --then click --role menuitem --name Delete --then confirm --then snapshot --aria --path docs/pr-shots/verify/catalog/catalog-client-delete-hg-after.aria.yml` |
| 13 | `catalog-member-view` | ok | `pnpm -s hg goto /clients --session member --then snapshot --aria --path docs/pr-shots/verify/catalog/catalog-member-view-hg.aria.yml` |
| 14 | `catalog-client-archive` | ok | `pnpm -s hg goto /clients\?status=archived --then click --role button --name More\ actions\ for\ Probe\ Client --then click --role menuitem --name Restore --then snapshot --aria` |
| 15 | `catalog-client-archive` | ok | `pnpm -s hg goto /clients --then snapshot --aria --path docs/pr-shots/verify/catalog/catalog-client-archive-hg-restored.aria.yml` |
| 16 | `catalog-client-search` | ok | `pnpm -s hg goto /clients\?q=zzz --then snapshot --aria --path docs/pr-shots/verify/catalog/catalog-client-search-hg-url.aria.yml` |
| 17 | `catalog-client-delete` | ok | `pnpm -s hg goto /clients --then click --role button --name More\ actions\ for\ Probe\ Client --then click --role menuitem --name Archive --then goto /clients\?status=archived --then click --role button --name More\ actions\ for\ Probe\ Client --then click --role menuitem --name Delete --then confirm` |
| 18 | `catalog-client-delete` | ok | `pnpm -s hg goto /clients\?status=all --then snapshot --aria --path docs/pr-shots/verify/catalog/catalog-client-delete-hg-after.aria.yml` |
| 19 | `guard-signup` | ok | `pnpm -s hg goto /signup --session cust --then fill --label Your\ name --value Guard\ Check --then fill --label Email --value guard+1796534119@sandbox.hourglass.test --then fill --label Password --value $PW --then fill --label Workspace\ name --value Kestrel\ Guard\ 1796534119 --then click --role button --name Create\ account` |
| 20 | `guard-read-only` | ok | `pnpm -s hg goto /clients --session cust --then fill --label Search\ clients --value acme --then click --role link --name Projects --then select --label Filter\ projects\ by\ status --option archived --then click --label Account\ menu --then snapshot --aria` |
| 21 | `guard-refused` | refused as expected: `customer workspace` | `pnpm -s hg goto /clients --session cust --then fill --label New\ client\ name --value Should\ Not\ Exist --then click --role button --name Add` |
| 22 | `guard-refused` | refused as expected: `customer workspace` | `pnpm -s hg fill --label New\ client\ name --value Should\ Not\ Exist --submit --session cust` |
| 23 | `guard-refused` | refused as expected: `customer workspace` | `pnpm -s hg timer start --session cust` |
| 24 | `guard-after` | ok | `pnpm -s hg goto /clients --session cust --then snapshot --aria --path docs/pr-shots/verify/catalog/guard-kestrel-clients-after.aria.yml` |

Outputs:

1. `catalog-client-add` (exit 0)

```json
{"ok": true, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3394/clients", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}, {"ok": true, "command": "fill", "filled": "element labelled \"New client name\"", "submitted": false, "url": "http://127.0.0.1:3394/clients", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "button named \"Add\"", "url": "http://127.0.0.1:3394/clients", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}, {"ok": true, "command": "screenshot", "url": "http://127.0.0.1:3394/clients", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false, "path": "docs/pr-shots/verify/catalog/catalog-client-add-hg-after.png"}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3394/clients", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false, "path": "docs/pr-shots/verify/catalog/catalog-client-add-hg-after.aria.yml", "lines": 52}]}
```

2. `catalog-client-add` (exit 0)

```json
{"ok": true, "steps": [{"ok": true, "command": "fill", "filled": "element labelled \"New client name\"", "submitted": false, "url": "http://127.0.0.1:3394/clients", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "button named \"Add\"", "url": "http://127.0.0.1:3394/clients", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3394/clients", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false, "path": "docs/pr-shots/verify/catalog/catalog-client-add-hg-duplicate.aria.yml", "lines": 54}]}
```

3. `catalog-client-rename` (exit 0)

```json
{"ok": true, "steps": [{"ok": true, "command": "reload", "url": "http://127.0.0.1:3394/clients", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "button named \"Rename Verify Client 1796533953\"", "url": "http://127.0.0.1:3394/clients", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}, {"ok": true, "command": "fill", "filled": "element labelled \"Client name\"", "submitted": false, "url": "http://127.0.0.1:3394/clients", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "button named \"Save name\"", "url": "http://127.0.0.1:3394/clients", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3394/clients", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false, "path": "docs/pr-shots/verify/catalog/catalog-client-rename-hg-after.aria.yml", "lines": 52}]}
```

4. `catalog-client-search` (exit 0)

```json
{"ok": true, "steps": [{"ok": true, "command": "fill", "filled": "element labelled \"Search clients\"", "submitted": false, "url": "http://127.0.0.1:3394/clients", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3394/clients", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false, "path": "docs/pr-shots/verify/catalog/catalog-client-search-hg-no-match.aria.yml", "lines": 52}]}
```

5. `catalog-client-archive` (exit 0)

```json
{"ok": true, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3394/clients", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "button named \"More actions for Verify Client 1796533953 Renamed\"", "url": "http://127.0.0.1:3394/clients", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "menuitem named \"Archive\"", "url": "http://127.0.0.1:3394/clients", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}, {"ok": true, "command": "select", "selected": "element labelled \"Filter clients by status\"", "values": ["archived"], "submitted": false, "url": "http://127.0.0.1:3394/clients", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3394/clients", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false, "path": "docs/pr-shots/verify/catalog/catalog-client-archive-hg-archived-view.aria.yml", "lines": 43}]}
```

6. `catalog-client-archive` (exit 1)

```json
{"ok": false, "command": "click", "error": "no visible button named \"More actions for Verify Client 1796533953 Renamed\"", "url": "http://127.0.0.1:3394/clients", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}
```

7. `catalog-project-create` (exit 0)

```json
{"ok": true, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3394/projects", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "button named \"Create project\"", "url": "http://127.0.0.1:3394/projects", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "button named \"Create\"", "url": "http://127.0.0.1:3394/projects", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3394/projects", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false, "path": "docs/pr-shots/verify/catalog/catalog-project-create-hg-empty-name.aria.yml", "lines": 30}]}
```

8. `catalog-project-create` (exit 0)

```json
{"ok": true, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3394/projects", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "button named \"Create project\"", "url": "http://127.0.0.1:3394/projects", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}, {"ok": true, "command": "fill", "filled": "element labelled \"Project name\"", "submitted": false, "url": "http://127.0.0.1:3394/projects", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}, {"ok": true, "command": "select", "selected": "element labelled \"Client\"", "values": ["__new__"], "submitted": false, "url": "http://127.0.0.1:3394/projects", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}, {"ok": true, "command": "fill", "filled": "element labelled \"New client name\"", "submitted": false, "url": "http://127.0.0.1:3394/projects", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "button named \"Add client\"", "url": "http://127.0.0.1:3394/projects", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "radio named \"Green\"", "url": "http://127.0.0.1:3394/projects", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "button named \"Create\"", "url": "http://127.0.0.1:3394/projects", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}, {"ok": true, "command": "screenshot", "url": "http://127.0.0.1:3394/projects", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false, "path": "docs/pr-shots/verify/catalog/catalog-project-create-hg-after.png"}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3394/projects", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false, "path": "docs/pr-shots/verify/catalog/catalog-project-create-hg-after.aria.yml", "lines": 55}]}
```

9. `catalog-project-edit` (exit 0)

```json
{"ok": true, "steps": [{"ok": true, "command": "click", "clicked": "button named \"Edit Verify Project 1796533953\"", "url": "http://127.0.0.1:3394/projects", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "radio named \"Purple\"", "url": "http://127.0.0.1:3394/projects", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "button named \"Save\"", "url": "http://127.0.0.1:3394/projects", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}, {"ok": true, "command": "screenshot", "url": "http://127.0.0.1:3394/projects", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false, "path": "docs/pr-shots/verify/catalog/catalog-project-edit-hg-after.png"}]}
```

10. `catalog-project-search` (exit 0)

```json
{"ok": true, "steps": [{"ok": true, "command": "fill", "filled": "element labelled \"Search projects\"", "submitted": false, "url": "http://127.0.0.1:3394/projects", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3394/projects", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false, "path": "docs/pr-shots/verify/catalog/catalog-project-search-hg-no-match.aria.yml", "lines": 55}]}
```

11. `catalog-project-archive` (exit 0)

```json
{"ok": true, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3394/projects", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "button named \"More actions for Verify Project 1796533953\"", "url": "http://127.0.0.1:3394/projects", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "menuitem named \"Archive\"", "url": "http://127.0.0.1:3394/projects", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}, {"ok": true, "command": "select", "selected": "element labelled \"Filter projects by status\"", "values": ["archived"], "submitted": false, "url": "http://127.0.0.1:3394/projects", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "button named \"More actions for Verify Project 1796533953\"", "url": "http://127.0.0.1:3394/projects?status=archived", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "menuitem named \"Restore\"", "url": "http://127.0.0.1:3394/projects?status=archived", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}, {"ok": true, "command": "select", "selected": "element labelled \"Filter projects by status\"", "values": ["active"], "submitted": false, "url": "http://127.0.0.1:3394/projects?status=archived", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3394/projects?status=archived", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false, "path": "docs/pr-shots/verify/catalog/catalog-project-archive-hg-restored.aria.yml", "lines": 42}]}
```

12. `catalog-client-delete` (exit 1)

```json
{"ok": false, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3394/clients", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}, {"ok": false, "command": "click", "error": "no visible button named \"More actions for Verify Client 1796533953 Renamed\"", "url": "http://127.0.0.1:3394/clients", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}]}
```

13. `catalog-member-view` (exit 0)

```json
{"ok": true, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3394/clients", "workspace": "Probe 1796534069", "customerWorkspace": false}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3394/clients", "workspace": "Probe 1796534069", "customerWorkspace": false, "path": "docs/pr-shots/verify/catalog/catalog-member-view-hg.aria.yml", "lines": 41}]}
```

14. `catalog-client-archive` (exit 0)

```json
{"ok": true, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3394/clients?status=archived", "workspace": "Probe 1796534069", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "button named \"More actions for Probe Client\"", "url": "http://127.0.0.1:3394/clients?status=archived", "workspace": "Probe 1796534069", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "menuitem named \"Restore\"", "url": "http://127.0.0.1:3394/clients?status=archived", "workspace": "Probe 1796534069", "customerWorkspace": false}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3394/clients?status=archived", "workspace": "Probe 1796534069", "customerWorkspace": false, "aria": "<43 lines of ARIA YAML>"}]}
```

15. `catalog-client-archive` (exit 0)

```json
{"ok": true, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3394/clients", "workspace": "Probe 1796534069", "customerWorkspace": false}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3394/clients", "workspace": "Probe 1796534069", "customerWorkspace": false, "path": "docs/pr-shots/verify/catalog/catalog-client-archive-hg-restored.aria.yml", "lines": 52}]}
```

16. `catalog-client-search` (exit 0)

```json
{"ok": true, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3394/clients?q=zzz", "workspace": "Probe 1796534069", "customerWorkspace": false}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3394/clients?q=zzz", "workspace": "Probe 1796534069", "customerWorkspace": false, "path": "docs/pr-shots/verify/catalog/catalog-client-search-hg-url.aria.yml", "lines": 43}]}
```

17. `catalog-client-delete` (exit 0)

```json
{"ok": true, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3394/clients", "workspace": "Probe 1796534069", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "button named \"More actions for Probe Client\"", "url": "http://127.0.0.1:3394/clients", "workspace": "Probe 1796534069", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "menuitem named \"Archive\"", "url": "http://127.0.0.1:3394/clients", "workspace": "Probe 1796534069", "customerWorkspace": false}, {"ok": true, "command": "goto", "url": "http://127.0.0.1:3394/clients?status=archived", "workspace": "Probe 1796534069", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "button named \"More actions for Probe Client\"", "url": "http://127.0.0.1:3394/clients?status=archived", "workspace": "Probe 1796534069", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "menuitem named \"Delete\"", "url": "http://127.0.0.1:3394/clients?status=archived", "workspace": "Probe 1796534069", "customerWorkspace": false, "dialog": {"type": "confirm", "message": "Delete \"Probe Client\" permanently? This can't be undone.", "accepted": true}}, {"ok": true, "command": "confirm", "dialog": {"type": "confirm", "message": "Delete \"Probe Client\" permanently? This can't be undone.", "accepted": true}, "url": "http://127.0.0.1:3394/clients?status=archived", "workspace": "Probe 1796534069", "customerWorkspace": false}]}
```

18. `catalog-client-delete` (exit 0)

```json
{"ok": true, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3394/clients?status=all", "workspace": "Probe 1796534069", "customerWorkspace": false}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3394/clients?status=all", "workspace": "Probe 1796534069", "customerWorkspace": false, "path": "docs/pr-shots/verify/catalog/catalog-client-delete-hg-after.aria.yml", "lines": 43}]}
```

19. `guard-signup` (exit 0)

```json
{"ok": true, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3394/signup", "workspace": null, "customerWorkspace": false}, {"ok": true, "command": "fill", "filled": "element labelled \"Your name\"", "submitted": false, "url": "http://127.0.0.1:3394/signup", "workspace": null, "customerWorkspace": false}, {"ok": true, "command": "fill", "filled": "element labelled \"Email\"", "submitted": false, "url": "http://127.0.0.1:3394/signup", "workspace": null, "customerWorkspace": false}, {"ok": true, "command": "fill", "filled": "element labelled \"Password\"", "submitted": false, "url": "http://127.0.0.1:3394/signup", "workspace": null, "customerWorkspace": false}, {"ok": true, "command": "fill", "filled": "element labelled \"Workspace name\"", "submitted": false, "url": "http://127.0.0.1:3394/signup", "workspace": null, "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "button named \"Create account\"", "url": "http://127.0.0.1:3394/tracker", "workspace": "Kestrel Guard 1796534119", "customerWorkspace": true}]}
```

20. `guard-read-only` (exit 0)

```json
{"ok": true, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3394/clients", "workspace": "Kestrel Guard 1796534119", "customerWorkspace": true}, {"ok": true, "command": "fill", "filled": "element labelled \"Search clients\"", "submitted": false, "url": "http://127.0.0.1:3394/clients", "workspace": "Kestrel Guard 1796534119", "customerWorkspace": true}, {"ok": true, "command": "click", "clicked": "link named \"Projects\"", "url": "http://127.0.0.1:3394/projects", "workspace": "Kestrel Guard 1796534119", "customerWorkspace": true}, {"ok": true, "command": "select", "selected": "element labelled \"Filter projects by status\"", "values": ["archived"], "submitted": false, "url": "http://127.0.0.1:3394/projects", "workspace": "Kestrel Guard 1796534119", "customerWorkspace": true}, {"ok": true, "command": "click", "clicked": "element labelled \"Account menu\"", "url": "http://127.0.0.1:3394/projects?status=archived", "workspace": "Kestrel Guard 1796534119", "customerWorkspace": true}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3394/projects?status=archived", "workspace": "Kestrel Guard 1796534119", "customerWorkspace": true, "aria": "<48 lines of ARIA YAML>"}]}
```

21. `guard-refused` (exit 1)

```json
{"ok": false, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3394/clients", "workspace": "Kestrel Guard 1796534119", "customerWorkspace": true}, {"ok": true, "command": "fill", "filled": "element labelled \"New client name\"", "submitted": false, "url": "http://127.0.0.1:3394/clients", "workspace": "Kestrel Guard 1796534119", "customerWorkspace": true}, {"ok": false, "command": "click", "error": "customer workspace", "url": "http://127.0.0.1:3394/clients", "workspace": "Kestrel Guard 1796534119"}]}
```

22. `guard-refused` (exit 1)

```json
{"ok": false, "command": "fill", "error": "customer workspace", "url": "http://127.0.0.1:3394/clients", "workspace": "Kestrel Guard 1796534119"}
```

23. `guard-refused` (exit 1)

```json
{"ok": false, "command": "timer", "error": "customer workspace", "url": "http://127.0.0.1:3394/tracker", "workspace": "Kestrel Guard 1796534119"}
```

24. `guard-after` (exit 0)

```json
{"ok": true, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3394/clients", "workspace": "Kestrel Guard 1796534119", "customerWorkspace": true}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3394/clients", "workspace": "Kestrel Guard 1796534119", "customerWorkspace": true, "path": "docs/pr-shots/verify/catalog/guard-kestrel-clients-after.aria.yml", "lines": 43}]}
```

Notes:

- Typed search: `fill --label "Search clients" --value zzz --then snapshot` still showed the unfiltered list. A fresh call didn't see `?q=` either, because `fill` without `--submit` doesn't wait and the browser closes before the 250 ms debounce. The same happened with `Search projects`. Those stale captures were deleted, and the recipe proves the filter with `goto "/clients?q=…"`.
- `select --label "Filter clients by status" --option archived --then snapshot` changed the URL, but the snapshot still showed the active list. The next call reopened `/clients` and found no archived row. The rerun reaches the archived list with a chained click, which waits, or with `goto "/clients?status=archived"`.
- Guard: the `guard-*` rows ran in a workspace named `Kestrel Guard <R>`. Read-only steps ran: `goto`, search `fill`, the `Projects` link, `select` on the status filter and `click --label "Account menu"`. `Add`, `fill … --submit` and `timer start` were refused with `customer workspace`. `guard-kestrel-clients-after.aria.yml` shows no client was created.
- Both timing gaps above are fixed in CLK-34 `257c5e2`, where `fill` and `select` settle. The typed search and the select-then-snapshot recipes pass there: see `RUN-hg-257c5e2.md`.
