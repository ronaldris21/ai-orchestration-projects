# Clients and projects

Owners and admins keep the workspace's clients and projects. Clients are added inline, renamed in place, searched, archived and restored. An archived client can be deleted permanently. Projects are created and edited in a dialog with a name, an optional client (one can be created inline), a color and a billable default, and are searched, archived and restored. Members see both lists read-only.

## Sub-features

- `catalog-client-add` adds a client inline. A duplicate name, ignoring case, shows an inline error. **Mutating.**
- `catalog-client-rename` renames a client in place. **Mutating.**
- `catalog-client-search` filters clients by name as you type. Read-only.
- `catalog-client-archive` archives a client, finds it under `Show archived`, and restores it. A client with active projects asks first, in a dialog that archives them with it. **Mutating.**
- `catalog-client-delete` permanently deletes an archived client. **Mutating, destructive.**
- `catalog-project-create` creates a project from the dialog, with an existing client or one created inline. **Mutating.**
- `catalog-project-edit` reopens the dialog prefilled and saves changes. **Mutating.**
- `catalog-project-search` filters projects by name as you type. Read-only.
- `catalog-project-archive` archives a project, finds it under `Archived`, and restores it. **Mutating.**
- `catalog-member-view` shows a member both lists without add, edit, rename or archive controls. Read-only.
- `catalog-pages` turns the pages of a list of more than 50 rows. Read-only.

## How to get to it (user POV)

- Sidebar → `Clients` (`/clients`). The filter, search and page live in the URL: `?status=archived|all`, `?q=<text>` and `?page=<n>`.
- Sidebar → `Projects` (`/projects`), with the same `?status=`, `?q=` and `?page=`, plus `?client=`, `?sort=` and `?dir=`.
- A workspace with no project at all shows one button, `Create your first project`: it has no `Create project` and no search box. It opens the same dialog.
- A list of more than 50 rows shows `Showing 1–50 of <N>` with `Previous` and `Next` links under it; one page shows no pager.

## Driving it with hg

The project recipes click `Create project`. In a workspace with no project yet, click `Create your first project` instead.

Preconditions:

- The build has the catalog. `/clients` shows `Add new client`, not "Coming in a later ticket" (see the README's build table).
- `HG_RUN` is set to your agent name (`../SKILL.md` → Launch). Recipes marked **writes** or **login** exit 2 without it.
- Mutating steps: signed in as an owner or admin of a workspace on a preview or :3100.
- Read-only steps on :3200: `pnpm -s hg login agency-owner` (4 clients, 8 projects) or `pnpm -s hg login freelancer`.
- `R=$(date +%s)` and `C=docs/pr-shots/verify/catalog`.

The commands ran on previews with earlier builds of the driver: `docs/pr-shots/verify/catalog/RUN-hg.md` (`7c21884`) and `RUN-hg-257c5e2.md`. Every command was then re-parsed against the merged driver's parser and guard.

- **Add a client (`catalog-client-add`, writes).** Run `pnpm -s hg goto /clients --then fill --label "New client name" --value "Verify Client $R" --then click --role button --name "Add" --then screenshot --path $C/catalog-client-add-after.png --then snapshot --aria --path $C/catalog-client-add-after.aria.yml`. The `Clients` table has a row `Verify Client <R>`. A fresh workspace showed `No clients yet` before.
- **Duplicate name (`catalog-client-add`, writes).** Run `pnpm -s hg fill --label "New client name" --value "VERIFY CLIENT $R" --then click --role button --name "Add" --then snapshot --aria --path $C/catalog-client-add-duplicate.aria.yml`. The snapshot has the alert `A client named "VERIFY CLIENT <R>" already exists` and still one row.
- **Rename (`catalog-client-rename`, writes).** Run `pnpm -s hg reload --then click --role button --name "Rename Verify Client $R" --then fill --label "Client name" --value "Verify Client $R Renamed" --then click --role button --name "Save name" --then snapshot --aria --path $C/catalog-client-rename-after.aria.yml`. The row shows the new name.
- **Search (`catalog-client-search`, writes).** Run `pnpm -s hg goto /clients --then fill --label "Search clients" --value zzz --then snapshot --aria --path $C/catalog-client-search-no-match.aria.yml`. The `url` ends in `?q=zzz`, and the list shows `No clients match "zzz"`. Typing part of a name instead, such as `--value Other`, leaves only the matching rows. `hg` counts every `fill` as a write, so this needs `HG_RUN` and is refused on :3200 and in customer workspaces. To check it where `hg` can't type (:3200 or a customer workspace), open the filtered URL instead: `goto "/clients?q=zzz" --then snapshot --aria`. That is read-only.
- **Archive and restore (`catalog-client-archive`, writes).** Run `pnpm -s hg goto /clients --then click --role button --name "More actions for Verify Client $R Renamed" --then click --role menuitem --name "Archive" --then select --label "Filter clients by status" --option archived --then snapshot --aria --path $C/catalog-client-archive-archived.aria.yml`. The `url` ends in `?status=archived`, and the row is listed without a `Rename …` button. A client with active projects (one that a project has been given) opens the dialog `Archive "<name>"?` on `Archive`: it names how many projects go with the client, and `click --role button --name "Archive client and projects"` archives them all, with `Undo` on the notice. Then run `pnpm -s hg click --role button --name "More actions for Verify Client $R Renamed" --then click --role menuitem --name "Restore" --then select --label "Filter clients by status" --option active --then snapshot --aria --path $C/catalog-client-archive-restored.aria.yml`, which shows the row back in the active list. A client archived together with projects asks first on `Restore`, in the dialog `Restore <name> and its <n> projects?`: `click --role button --name "Restore both"` restores those projects too, `--name "Restore client only"` leaves them archived.
- **Delete (`catalog-client-delete`, writes).** On a preview only, archive the client as above. Then run `pnpm -s hg goto "/clients?status=archived" --then click --role button --name "More actions for Verify Client $R Renamed" --then click --role menuitem --name "Delete" --then confirm`. The `Delete` click reports `dialog.accepted: true`. `pnpm -s hg goto "/clients?status=all" --then snapshot --aria` no longer has the client.
- **Empty project name (`catalog-project-create`, writes).** Run `pnpm -s hg goto /projects --then click --role button --name "Create project" --then click --role button --name "Create" --then snapshot --aria --path $C/catalog-project-create-empty-name.aria.yml`. The dialog shows the alert `Project name is required`.
- **Create a project with a new client (`catalog-project-create`, writes).** Run `pnpm -s hg goto /projects --then click --role button --name "Create project" --then fill --label "Project name" --value "Verify Project $R" --then select --label "Client" --option "+ Create client" --then fill --label "New client name" --value "Inline Client $R" --then click --role button --name "Add client" --then click --role radio --name "Green" --then click --role button --name "Create" --then screenshot --path $C/catalog-project-create-after.png --then snapshot --aria --path $C/catalog-project-create-after.aria.yml`. The `Projects` table has a row with `Verify Project <R>`, `Inline Client <R>` and `Billable`.
- **Edit (`catalog-project-edit`, writes).** Run `pnpm -s hg click --role button --name "Edit Verify Project $R" --then click --role radio --name "Purple" --then click --role button --name "Save" --then screenshot --path $C/catalog-project-edit-after.png`. The row's dot is purple.
- **Search projects (`catalog-project-search`, writes).** Run `pnpm -s hg goto /projects --then fill --label "Search projects" --value nothing-like-this --then snapshot --aria`. The `url` ends in `?q=nothing-like-this`, and the list shows `No projects match "nothing-like-this"`. *Not run against the merged driver; the client search uses the same pattern.* On :3200 or in a customer workspace, use `goto "/projects?q=nothing-like-this" --then snapshot --aria`.
- **Archive and restore a project (`catalog-project-archive`, writes).** Run `pnpm -s hg goto /projects --then click --role button --name "More actions for Verify Project $R" --then click --role menuitem --name "Archive" --then select --label "Filter projects by status" --option archived --then click --role button --name "More actions for Verify Project $R" --then click --role menuitem --name "Restore" --then select --label "Filter projects by status" --option active --then snapshot --aria`. The snapshot shows the row active again.
- **Pages (`catalog-pages`, read-only).** With more than 50 rows, run `pnpm -s hg goto "/clients?page=2" --then snapshot --aria`. The snapshot has the navigation `Pages` with `Showing 51–…`. A page past the end lands on the last page, and the `url` says so.
- **Member view (`catalog-member-view`, login).** Run `pnpm -s hg goto /clients --session member --then snapshot --aria --path $C/catalog-member-view.aria.yml` (a member from `team-roles.md` → `team-accept`). On :3200, run `pnpm -s hg login requester --then goto /clients --then snapshot --aria`. The snapshot reads `Only workspace owners and admins can add or change clients.` It has no `New client name`, no `Rename …` and no `More actions for …`. On `/projects`, there's no `Create project`, and it reads `Only workspace owners and admins can create or change projects.`

## Gotchas

- The search box and the status filter both write the URL (`?q=`, `?status=`). A snapshot shows the URL a user would share, so check the `url` as well as the list.
- Quote `goto` paths that contain `?`, or zsh stops with `no matches found`.
- The `Add` button's accessible name is exactly `Add`, and `hg` matches names exactly. In the project dialog, `Create` and `Save` submit, and `Create project` opens the dialog.
- Next's route announcer is also an `alert`. Find form errors by their text.
- The duplicate-name error quotes the name as you typed it, not the stored one.
- `Delete` on an archived client can't be undone. If the client still has projects, the row shows `This client still has projects. Archive it instead, or move or delete its projects first.` Without `--then confirm`, the dialog is dismissed and nothing is deleted.
- Archived clients don't appear in the project dialog's `Client` list. Editing a project whose client is archived shows `(archived client)`.
- Members can't change clients or projects, but they can add tags (`tags.md`). Don't carry this file's member rule over to tags.
- On :3200, recipes are look-only: `login`, `goto`, sidebar links by `--role link`, and captures. Filter by URL (`goto "/clients?q=…"`, `goto "/clients?status=archived"`) instead of typing or using the status select (`fill` and `select` are refused there), because :3200 allows only GET requests and the login POST (`../SKILL.md` → The production rule). `Add`, `Rename …`, `More actions for …`, `Create project`, menu items and radios are refused with `production (:3200) is read-only for hg`. In a customer-named workspace on a preview or :3100, the same steps fail with `customer workspace`. That includes `More actions for …`, even though it only opens a menu.
