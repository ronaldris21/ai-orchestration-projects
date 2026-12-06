# team-roles: verify-hourglass run with the real `pnpm hg` (CLK-33)

- Date: 2026-12-06
- Build: a local throwaway merge, never pushed, of `t/CLK-11-projects-page@383b485` (auth, team, clients, projects) and `t/CLK-34-hg-driver-cli@7c21884` (`pnpm hg`, frozen interface). Launched with `pnpm pipeline preview` at `http://127.0.0.1:3394` (`HG_URL`).
- Doctor: `pnpm -s hg doctor` → `ok: true`, `env: preview`, `db: ok`, port allowed. `PERSONA_PASSWORD` wasn't set, so persona `login` wasn't exercised.
- Users: fresh sandbox sign-ups (`verify+<R>@`, `probe+<R>@`, `guard+<R>@sandbox.hourglass.test`) with throwaway passwords, shown as `$PW`. Invite tokens are masked as `/invite/<token>`.
- Cleanup: `kill -INT <preview pid>`, after which port 3394 was down. The run's `hg` session files were deleted, and this evidence was kept.
- Commands and outputs below are verbatim, except that ARIA payloads are trimmed to a line count.

| # | Sub-feature | Result | Command |
|---|---|---|---|
| 1 | `team-list` | ok | `pnpm -s hg goto /team --then snapshot --aria --path docs/pr-shots/verify/team-roles/team-list-hg.aria.yml` |
| 2 | `team-invite` | ok | `pnpm -s hg fill --label Add\ new\ member --value verify+m1796533953@sandbox.hourglass.test --then click --role button --name Invite --then snapshot --aria` |
| 3 | `team-role-change` | failed: its precondition failed earlier in the first pass (see notes); passed on the rerun | `pnpm -s hg goto /team --then select --label Role\ for\ Verify\ Member --option admin --then click --role button --name Save --then snapshot --aria --path docs/pr-shots/verify/team-roles/team-role-change-hg-after.aria.yml` |
| 4 | `team-remove` | failed: its precondition failed earlier in the first pass (see notes); passed on the rerun | `pnpm -s hg click --role button --name Remove\ Verify\ Member --then confirm --then snapshot --aria --path docs/pr-shots/verify/team-roles/team-remove-hg-after.aria.yml` |
| 5 | `settings-rename` | ok | `pnpm -s hg goto /settings --then click --role button --name Edit --then fill --label Workspace\ name --value Verify\ 1796533953\ Renamed --submit --then screenshot --path docs/pr-shots/verify/team-roles/settings-rename-hg-after.png` |
| 6 | `team-list` | ok | `pnpm -s hg goto /team --then snapshot --aria --path docs/pr-shots/verify/team-roles/team-list-hg.aria.yml` |
| 7 | `team-invite` | ok | `pnpm -s hg fill --label Add\ new\ member --value verify+m1796534119@sandbox.hourglass.test --then click --role button --name Invite --then snapshot --aria` |
| 8 | `team-accept` | ok | `pnpm -s hg goto /invite/<token> --session member --then click --role link --name Create\ an\ account\ to\ join --then fill --label Your\ name --value Verify\ Member --then fill --label Password --value $PW --then click --role button --name Create\ account --then click --role button --name Accept\ invite --then screenshot --path docs/pr-shots/verify/team-roles/team-accept-hg-after.png` |
| 9 | `team-member-view` | ok | `pnpm -s hg goto /team --session member --then snapshot --aria --path docs/pr-shots/verify/team-roles/team-member-view-hg.aria.yml` |
| 10 | `team-role-change` | ok | `pnpm -s hg goto /team --then select --label Role\ for\ Verify\ Member --option admin --then click --role button --name Save --then snapshot --aria --path docs/pr-shots/verify/team-roles/team-role-change-hg-after.aria.yml` |
| 11 | `team-remove` | ok | `pnpm -s hg click --role button --name Remove\ Verify\ Member --then confirm --then snapshot --aria --path docs/pr-shots/verify/team-roles/team-remove-hg-after.aria.yml` |
| 12 | `team-remove` | ok | `pnpm -s hg reload --session member` |

Outputs:

1. `team-list` (exit 0)

```json
{"ok": true, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3394/team", "workspace": "Verify 1796533953", "customerWorkspace": false}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3394/team", "workspace": "Verify 1796533953", "customerWorkspace": false, "path": "docs/pr-shots/verify/team-roles/team-list-hg.aria.yml", "lines": 54}]}
```

2. `team-invite` (exit 0)

```json
{"ok": true, "steps": [{"ok": true, "command": "fill", "filled": "element labelled \"Add new member\"", "submitted": false, "url": "http://127.0.0.1:3394/team", "workspace": "Verify 1796533953", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "button named \"Invite\"", "url": "http://127.0.0.1:3394/team", "workspace": "Verify 1796533953", "customerWorkspace": false}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3394/team", "workspace": "Verify 1796533953", "customerWorkspace": false, "aria": "<63 lines of ARIA YAML>"}]}
```

3. `team-role-change` (exit 1)

```json
{"ok": false, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3394/team", "workspace": "Verify 1796533953", "customerWorkspace": false}, {"ok": false, "command": "select", "error": "no visible element labelled \"Role for Verify Member\"", "url": "http://127.0.0.1:3394/team", "workspace": "Verify 1796533953", "customerWorkspace": false}]}
```

4. `team-remove` (exit 1)

```json
{"ok": false, "command": "click", "error": "no visible button named \"Remove Verify Member\"", "url": "http://127.0.0.1:3394/team", "workspace": "Verify 1796533953", "customerWorkspace": false}
```

5. `settings-rename` (exit 0)

```json
{"ok": true, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3394/settings", "workspace": "Verify 1796533953", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "button named \"Edit\"", "url": "http://127.0.0.1:3394/settings", "workspace": "Verify 1796533953", "customerWorkspace": false}, {"ok": true, "command": "fill", "filled": "element labelled \"Workspace name\"", "submitted": true, "url": "http://127.0.0.1:3394/settings", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false}, {"ok": true, "command": "screenshot", "url": "http://127.0.0.1:3394/settings", "workspace": "Verify 1796533953 Renamed", "customerWorkspace": false, "path": "docs/pr-shots/verify/team-roles/settings-rename-hg-after.png"}]}
```

6. `team-list` (exit 0)

```json
{"ok": true, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3394/team", "workspace": "Probe 1796534069", "customerWorkspace": false}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3394/team", "workspace": "Probe 1796534069", "customerWorkspace": false, "path": "docs/pr-shots/verify/team-roles/team-list-hg.aria.yml", "lines": 54}]}
```

7. `team-invite` (exit 0)

```json
{"ok": true, "steps": [{"ok": true, "command": "fill", "filled": "element labelled \"Add new member\"", "submitted": false, "url": "http://127.0.0.1:3394/team", "workspace": "Probe 1796534069", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "button named \"Invite\"", "url": "http://127.0.0.1:3394/team", "workspace": "Probe 1796534069", "customerWorkspace": false}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3394/team", "workspace": "Probe 1796534069", "customerWorkspace": false, "aria": "<63 lines of ARIA YAML>"}]}
```

8. `team-accept` (exit 0)

```json
{"ok": true, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3394/invite/<token>", "workspace": null, "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "link named \"Create an account to join\"", "url": "http://127.0.0.1:3394/signup?invite=tiGY0wsaBGN9ReMUiBaB8zkf70_cS331", "workspace": null, "customerWorkspace": false}, {"ok": true, "command": "fill", "filled": "element labelled \"Your name\"", "submitted": false, "url": "http://127.0.0.1:3394/signup?invite=tiGY0wsaBGN9ReMUiBaB8zkf70_cS331", "workspace": null, "customerWorkspace": false}, {"ok": true, "command": "fill", "filled": "element labelled \"Password\"", "submitted": false, "url": "http://127.0.0.1:3394/signup?invite=tiGY0wsaBGN9ReMUiBaB8zkf70_cS331", "workspace": null, "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "button named \"Create account\"", "url": "http://127.0.0.1:3394/invite/<token>", "workspace": null, "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "button named \"Accept invite\"", "url": "http://127.0.0.1:3394/tracker", "workspace": "Probe 1796534069", "customerWorkspace": false}, {"ok": true, "command": "screenshot", "url": "http://127.0.0.1:3394/tracker", "workspace": "Probe 1796534069", "customerWorkspace": false, "path": "docs/pr-shots/verify/team-roles/team-accept-hg-after.png"}]}
```

9. `team-member-view` (exit 0)

```json
{"ok": true, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3394/team", "workspace": "Probe 1796534069", "customerWorkspace": false}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3394/team", "workspace": "Probe 1796534069", "customerWorkspace": false, "path": "docs/pr-shots/verify/team-roles/team-member-view-hg.aria.yml", "lines": 48}]}
```

10. `team-role-change` (exit 0)

```json
{"ok": true, "steps": [{"ok": true, "command": "goto", "url": "http://127.0.0.1:3394/team", "workspace": "Probe 1796534069", "customerWorkspace": false}, {"ok": true, "command": "select", "selected": "element labelled \"Role for Verify Member\"", "values": ["admin"], "submitted": false, "url": "http://127.0.0.1:3394/team", "workspace": "Probe 1796534069", "customerWorkspace": false}, {"ok": true, "command": "click", "clicked": "button named \"Save\"", "url": "http://127.0.0.1:3394/team", "workspace": "Probe 1796534069", "customerWorkspace": false}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3394/team", "workspace": "Probe 1796534069", "customerWorkspace": false, "path": "docs/pr-shots/verify/team-roles/team-role-change-hg-after.aria.yml", "lines": 64}]}
```

11. `team-remove` (exit 0)

```json
{"ok": true, "steps": [{"ok": true, "command": "click", "clicked": "button named \"Remove Verify Member\"", "url": "http://127.0.0.1:3394/team", "workspace": "Probe 1796534069", "customerWorkspace": false, "dialog": {"type": "confirm", "message": "Remove Verify Member from this workspace?", "accepted": true}}, {"ok": true, "command": "confirm", "dialog": {"type": "confirm", "message": "Remove Verify Member from this workspace?", "accepted": true}, "url": "http://127.0.0.1:3394/team", "workspace": "Probe 1796534069", "customerWorkspace": false}, {"ok": true, "command": "snapshot", "url": "http://127.0.0.1:3394/team", "workspace": "Probe 1796534069", "customerWorkspace": false, "path": "docs/pr-shots/verify/team-roles/team-remove-hg-after.aria.yml", "lines": 54}]}
```

12. `team-remove` (exit 0)

```json
{"ok": true, "command": "reload", "url": "http://127.0.0.1:3394/welcome", "workspace": null, "customerWorkspace": false}
```

Notes:

- On the first pass, `--session` came before the command name. `hg` reads the first token as the command, so those calls exited 2 with `unknown command "--session"`. That failure cascaded into the role-change and remove steps marked above. The rerun puts `--session` after the command, and SKILL.md → Drive now says so.
- After `Save`, the role badge reads `Admin`, but the row's `Role for Verify Member` select shows `Member` (`team-role-change-hg-after.aria.yml`). That's an app finding for the PM.
