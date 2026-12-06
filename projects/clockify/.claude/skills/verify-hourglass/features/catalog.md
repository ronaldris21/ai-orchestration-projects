# Clients and projects

Owners and admins keep the workspace's clients and projects. Clients are added inline, renamed in place, searched, archived and restored. An archived client can be deleted permanently. Projects are created and edited in a dialog with a name, an optional client (one can be created inline), a color and a billable default, and are searched, archived and restored. Members see both lists read-only.

## Sub-features

- `catalog-client-add` adds a client inline. A duplicate name, ignoring case, shows an inline error. **Mutating.**
- `catalog-client-rename` renames a client in place. **Mutating.**
- `catalog-client-search` filters clients by name as you type. Read-only.
- `catalog-client-archive` archives a client, finds it under `Show archived`, and restores it. **Mutating.**
- `catalog-client-delete` permanently deletes an archived client. **Mutating, destructive.**
- `catalog-project-create` creates a project from the dialog, with an existing client or one created inline. **Mutating.**
- `catalog-project-edit` reopens the dialog prefilled and saves changes. **Mutating.**
- `catalog-project-search` filters projects by name as you type. Read-only.
- `catalog-project-archive` archives a project, finds it under `Archived`, and restores it. **Mutating.**
- `catalog-member-view` shows a member both lists without add, edit, rename or archive controls. Read-only.

## How to get to it (user POV)

- Sidebar → `Clients` (`/clients`). The filter and search state live in the URL: `?status=archived|all` and `?q=<text>`.
- Sidebar → `Projects` (`/projects`), with the same `?status=` and `?q=`.
- On an empty Projects list, the `Create your first project` button opens the same dialog as `Create project`.

## Driving it with hg

Preconditions:

- The build has the catalog. `/clients` shows `Add new client`, not "Coming in a later ticket" (see the README's build table).
- Mutating steps: signed in as an owner or admin of a preview workspace or a sandbox.
- Read-only steps on :3200: `owner@brightline.test` (4 clients, 8 projects) or `dev@nomad.test`.

- **Open Clients (`catalog-client-search`).** Run `pnpm -s hg click --role link --name "Clients"`. The heading is `Clients`. A fresh workspace shows `No clients yet`.
- **Add a client (`catalog-client-add`).** Run `pnpm -s hg fill --label "New client name" --value "Verify Client <run>"`, then `pnpm -s hg click --role button --name "Add"`. The `Clients` table gains a row `Verify Client <run>`, and the field is empty again.
- **Duplicate name (`catalog-client-add`).** Add the same name in different case. An alert reads `A client named "<name as typed>" already exists`, and the row count doesn't change.
- **Rename (`catalog-client-rename`).** Run `pnpm -s hg click --role button --name "Rename Verify Client <run>"`, `pnpm -s hg fill --label "Client name" --value "Verify Client <run> Renamed"` and `pnpm -s hg click --role button --name "Save name"`. The row shows the new name.
- **Search (`catalog-client-search`).** Run `pnpm -s hg fill --label "Search clients" --value "zzz"`. After about 250 ms the list shows `No clients match "zzz"`. Clear the search with `--value ""`, and the rows return.
- **Archive and restore (`catalog-client-archive`).** Run `pnpm -s hg click --role button --name "More actions for <client>"`, then `pnpm -s hg click --role menuitem --name "Archive"`. The row leaves the active list. Set `Filter clients by status` to `Show archived`, and the row is there. Its `More actions` menu has `Restore` and `Delete`. `Restore` brings it back to the active list.
- **Create a project with a new client (`catalog-project-create`).** Click the sidebar link `Projects`, then run `pnpm -s hg click --role button --name "Create project"`. A dialog `Create new project` opens with `Billable by default` checked. Run `pnpm -s hg fill --label "Project name" --value "Verify Project <run>"`, choose `+ Create client` in `Client`, fill `New client name`, click `Add client`, pick a color with `pnpm -s hg click --role radio --name "Green"`, and click `Create`. The dialog closes, and the `Projects` table has a row with the project, its client and `Billable`.
- **Empty name (`catalog-project-create`).** In the dialog, click `Create` with an empty name. An alert reads `Project name is required`.
- **Edit (`catalog-project-edit`).** Run `pnpm -s hg click --role button --name "Edit Verify Project <run>"`. The dialog `Edit project` opens prefilled. Click radio `Purple`, then click `Save`. The row's color dot changes.
- **Search projects (`catalog-project-search`).** Run `pnpm -s hg fill --label "Search projects" --value "nothing-like-this"`. The list shows `No projects match "nothing-like-this"`.
- **Archive a project (`catalog-project-archive`).** Click `More actions for <project>`, then click menuitem `Archive`. Set `Filter projects by status` to `Archived`, click `More actions for <project>`, then click menuitem `Restore`.
- **Member view (`catalog-member-view`).** As a member, open `Clients`. The page reads `Only workspace owners and admins can add or change clients.` There's no `New client name`, no `Rename …` and no `More actions for …`. On `Projects`, there's no `Create project` and no `Edit …`, and the page reads `Only workspace owners and admins can create or change projects.`
- **Proof.** Capture each list before and after each change: `pnpm -s hg screenshot docs/pr-shots/verify/catalog/<id>-<step>.png` and `pnpm -s hg snapshot --aria > docs/pr-shots/verify/catalog/<id>-<step>.aria.json`. For persistence, navigate away and back to the list and capture again.

## Gotchas

- The status filters (`Filter clients by status`, `Filter projects by status`) and the dialog's `Client` field are native `<select>` elements. Without an `hg select` command, the archived views and inline client creation are not drivable. Report them as not driven. A plain Playwright `selectOption` works.
- The `Add` button's accessible name is exactly `Add`. In the project dialog, `Add client` is a different button. Match the name exactly.
- Search is debounced by 250 ms and updates the URL. Assert on the list or the empty state, not right after typing.
- The duplicate-name error quotes the name as you typed it, not the stored one.
- `Delete` on an archived client opens a browser `confirm()` and can't be undone. If the client still has projects, the row shows `This client still has projects. Archive it instead, or move or delete its projects first.` Run it on a preview only.
- Archived clients don't appear in the project dialog's `Client` list. Editing a project whose client is archived shows `(archived client)`.
- Members can't change clients or projects, but they can add tags (`tags.md`). Don't carry this file's member rule over to tags.
- In Brightline, Nomad and Kestrel on :3200, the journeys here are read-only by intent (`catalog-client-search`, `catalog-project-search`, `catalog-member-view`). But the `hg` guard refuses every `click` and `fill` there, including the sidebar link and the search box. So `hg` can show only the page you land on after `login`. Report those journeys as not driven in customer workspaces until `hg` has a read-only way to navigate. Run them in a sandbox instead.
