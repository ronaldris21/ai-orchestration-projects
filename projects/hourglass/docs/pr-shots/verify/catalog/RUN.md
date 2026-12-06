# catalog: verify-hourglass dry run (CLK-33)

- Date: 2026-12-05
- Target: preview `http://127.0.0.1:3342`, started with `pnpm pipeline preview` from `t/CLK-11-projects-page` at `383b485`. That branch includes CLK-3 (auth, team) and CLK-5 (clients).
- Doctor: `pnpm hg` isn't merged yet (CLK-34), so the stand-in ran: `curl -s $HG_TARGET/api/health` → `{"status":"ok","env":"preview","version":"383b485","db":"ok"}` (HTTP 200).
- Driver: plain Playwright (headless Chromium, 1440×800), following `features/catalog.md` step by step. `hg` wasn't available. ARIA snapshots are Playwright's YAML (`.aria.yml`), not `hg snapshot --aria` JSON.
- User: a fresh sandbox owner `verify+mxbdg1ar@sandbox.hourglass.test` in workspace `Verify mxbdg1ar`, with a throwaway password that was never printed. The preview's database was dropped at cleanup.
- Cleanup: `kill -INT <preview pid>`. Port 3342 stopped answering, and `preview_1796533051010_a9ef01` no longer exists on db-test. This evidence was kept.

| # | Sub-feature | Step | User action | Result | Files |
|---|---|---|---|---|---|
| 1 | `catalog-client-search` | empty | sidebar > Clients | ok (112 ms) | `catalog-client-search-empty.png`, `catalog-client-search-empty.aria.yml` |
| 2 | `catalog-client-add` | after | add a client inline | ok (160 ms) | `catalog-client-add-after.png`, `catalog-client-add-after.aria.yml` |
| 3 | `catalog-client-add` | duplicate | add the same name in upper case | ok (120 ms) | `catalog-client-add-duplicate.png`, `catalog-client-add-duplicate.aria.yml` |
| 4 | `catalog-client-rename` | after | rename in place | ok (129 ms) | `catalog-client-rename-after.png`, `catalog-client-rename-after.aria.yml` |
| 5 | `catalog-client-search` | no-match | search zzz | ok (833 ms) | `catalog-client-search-no-match.png`, `catalog-client-search-no-match.aria.yml` |
| 6 | `catalog-client-search` | cleared | clear the search | ok (322 ms) | `catalog-client-search-cleared.png`, `catalog-client-search-cleared.aria.yml` |
| 7 | `catalog-client-archive` | archived-view | archive, then Show archived | ok (386 ms) | `catalog-client-archive-archived-view.png`, `catalog-client-archive-archived-view.aria.yml` |
| 8 | `catalog-client-archive` | restored | restore, then Show active | ok (413 ms) | `catalog-client-archive-restored.png`, `catalog-client-archive-restored.aria.yml` |
| 9 | `catalog-project-create` | empty-name | Create project with no name | ok (435 ms) | `catalog-project-create-empty-name.png`, `catalog-project-create-empty-name.aria.yml` |
| 10 | `catalog-project-create` | after | create with an inline client and Green | ok (519 ms) | `catalog-project-create-after.png`, `catalog-project-create-after.aria.yml` |
| 11 | `catalog-project-edit` | after | Edit > Purple > Save | ok (693 ms) | `catalog-project-edit-after.png`, `catalog-project-edit-after.aria.yml` |
| 12 | `catalog-project-search` | no-match | search projects | ok (1116 ms) | `catalog-project-search-no-match.png`, `catalog-project-search-no-match.aria.yml` |
| 13 | `catalog-project-create` | persisted | hard reload /projects and /clients (second view) | ok (242 ms) | `catalog-project-create-persisted.png`, `catalog-project-create-persisted.aria.yml` |

Step results, as JSON:

```json
[
 {
  "feature": "catalog",
  "id": "catalog-client-search",
  "step": "empty",
  "action": "sidebar > Clients",
  "ok": true,
  "url": "http://127.0.0.1:3342/clients",
  "detail": null,
  "ms": 112
 },
 {
  "feature": "catalog",
  "id": "catalog-client-add",
  "step": "after",
  "action": "add a client inline",
  "ok": true,
  "url": "http://127.0.0.1:3342/clients",
  "detail": null,
  "ms": 160
 },
 {
  "feature": "catalog",
  "id": "catalog-client-add",
  "step": "duplicate",
  "action": "add the same name in upper case",
  "ok": true,
  "url": "http://127.0.0.1:3342/clients",
  "detail": null,
  "ms": 120
 },
 {
  "feature": "catalog",
  "id": "catalog-client-rename",
  "step": "after",
  "action": "rename in place",
  "ok": true,
  "url": "http://127.0.0.1:3342/clients",
  "detail": null,
  "ms": 129
 },
 {
  "feature": "catalog",
  "id": "catalog-client-search",
  "step": "no-match",
  "action": "search zzz",
  "ok": true,
  "url": "http://127.0.0.1:3342/clients?q=zzz",
  "detail": null,
  "ms": 833
 },
 {
  "feature": "catalog",
  "id": "catalog-client-search",
  "step": "cleared",
  "action": "clear the search",
  "ok": true,
  "url": "http://127.0.0.1:3342/clients",
  "detail": null,
  "ms": 322
 },
 {
  "feature": "catalog",
  "id": "catalog-client-archive",
  "step": "archived-view",
  "action": "archive, then Show archived",
  "ok": true,
  "url": "http://127.0.0.1:3342/clients?status=archived",
  "detail": null,
  "ms": 386
 },
 {
  "feature": "catalog",
  "id": "catalog-client-archive",
  "step": "restored",
  "action": "restore, then Show active",
  "ok": true,
  "url": "http://127.0.0.1:3342/clients",
  "detail": null,
  "ms": 413
 },
 {
  "feature": "catalog",
  "id": "catalog-project-create",
  "step": "empty-name",
  "action": "Create project with no name",
  "ok": true,
  "url": "http://127.0.0.1:3342/projects",
  "detail": null,
  "ms": 435
 },
 {
  "feature": "catalog",
  "id": "catalog-project-create",
  "step": "after",
  "action": "create with an inline client and Green",
  "ok": true,
  "url": "http://127.0.0.1:3342/projects",
  "detail": null,
  "ms": 519
 },
 {
  "feature": "catalog",
  "id": "catalog-project-edit",
  "step": "after",
  "action": "Edit > Purple > Save",
  "ok": true,
  "url": "http://127.0.0.1:3342/projects",
  "detail": null,
  "ms": 693
 },
 {
  "feature": "catalog",
  "id": "catalog-project-search",
  "step": "no-match",
  "action": "search projects",
  "ok": true,
  "url": "http://127.0.0.1:3342/projects",
  "detail": null,
  "ms": 1116
 },
 {
  "feature": "catalog",
  "id": "catalog-project-create",
  "step": "persisted",
  "action": "hard reload /projects and /clients (second view)",
  "ok": true,
  "url": "http://127.0.0.1:3342/clients",
  "detail": null,
  "ms": 242
 }
]
```

Findings fed back into `features/catalog.md`:

- Next.js's route announcer is also `role=alert`, and it holds the page title. A bare `getByRole('alert')` matches two elements, which made the first attempt at the duplicate step fail. Filter it by text, for example `already exists`.
