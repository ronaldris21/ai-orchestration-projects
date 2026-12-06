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
- Read-only steps on :3200: `pnpm -s hg login agency-owner` (4 clients, 8 projects) or `pnpm -s hg login freelancer`.
- `R` holds a unique suffix (`R=$(date +%s)`), and `D=docs/pr-shots/verify/catalog`.

- **Open Clients (`catalog-client-search`).** Run `pnpm -s hg click --role link --name "Clients" --then snapshot --aria`. The `aria` field has heading `Clients`. A fresh workspace shows `No clients yet`.
- **Add a client (`catalog-client-add`).** Run `pnpm -s hg fill --label "New client name" --value "Verify Client $R" --then click --role button --name "Add"`. Check with a fresh call: `pnpm -s hg screenshot --path $D/catalog-client-add-after.png --then snapshot --aria --path $D/catalog-client-add-after.aria.yml`. The `Clients` table has a row `Verify Client <R>`.
- **Duplicate name (`catalog-client-add`).** Run `pnpm -s hg fill --label "New client name" --value "VERIFY CLIENT $R" --then click --role button --name "Add" --then snapshot --aria`. The alert `A client named "VERIFY CLIENT <R>" already exists` exists only in that page, so it must be in this call's snapshot. If it isn't there yet, the result is inconclusive (see Gotchas). A fresh call still shows one row.
- **Rename (`catalog-client-rename`).** Run `pnpm -s hg click --role button --name "Rename Verify Client $R" --then fill --label "Client name" --value "Verify Client $R Renamed" --then click --role button --name "Save name"`. A fresh-call snapshot shows the new name.
- **Search (`catalog-client-search`).** Run `pnpm -s hg fill --label "Search clients" --value "zzz" --then snapshot --aria`. This is read-only, so it runs in customer workspaces too. After the 250 ms debounce, the list shows `No clients match "zzz"`, and later calls reopen `/clients?q=zzz`. Clear it with `--value ""`.
- **Archive (`catalog-client-archive`).** Run `pnpm -s hg click --role button --name "More actions for Verify Client $R Renamed" --then click --role menuitem --name "Archive"`. A fresh-call snapshot no longer has the row.
- **Create a project (`catalog-project-create`).** Run `pnpm -s hg click --role link --name "Projects" --then click --role button --name "Create project" --then fill --label "Project name" --value "Verify Project $R" --then click --role radio --name "Green" --then click --role button --name "Create"`. A fresh-call snapshot of `Projects` has a row with `Verify Project <R>`, `—` for client and `Billable`.
- **Empty name (`catalog-project-create`).** Run `pnpm -s hg click --role button --name "Create project" --then click --role button --name "Create" --then snapshot --aria`. The dialog shows the alert `Project name is required`.
- **Edit (`catalog-project-edit`).** Run `pnpm -s hg click --role button --name "Edit Verify Project $R" --then click --role radio --name "Purple" --then click --role button --name "Save"`. A fresh-call screenshot shows a purple dot.
- **Search projects (`catalog-project-search`).** Run `pnpm -s hg fill --label "Search projects" --value "nothing-like-this" --then snapshot --aria`. The list shows `No projects match "nothing-like-this"`. This is read-only.
- **Archive a project (`catalog-project-archive`).** Run `pnpm -s hg click --role button --name "More actions for Verify Project $R" --then click --role menuitem --name "Archive"`. A fresh-call snapshot no longer has the row.
- **Member view (`catalog-member-view`).** On :3200, run `pnpm -s hg login requester --then click --role link --name "Clients" --then snapshot --aria`. The snapshot reads `Only workspace owners and admins can add or change clients.` It has no `New client name` field, no `Rename …` button and no `More actions for …` button. On `Projects`, there's no `Create project`, and it reads `Only workspace owners and admins can create or change projects.`
- **Not drivable with `hg` at `cffdc88`:**
  - The archived views and `Restore`: `Filter clients by status` and `Filter projects by status` are `<select>` elements, and there's no `goto` to open `?status=archived`.
  - Choosing a client in the project dialog, including `+ Create client`: it's a `<select>`.
  - `catalog-client-delete`: it needs a `confirm()` dialog.

  Report these as not driven. The 2026-12-05 Playwright run in `docs/pr-shots/verify/catalog/RUN.md` covered them by hand.

## Gotchas

- `click` returns before the server answers, so a snapshot in the same call can show the page before the change. For persistent changes, prove them from a fresh call. A client-only message, such as a duplicate-name alert or the dialog's validation, exists only in the same call. If it's missing from that snapshot, record the step as inconclusive, not as failed.
- Search is debounced by 250 ms before the URL and list update. A snapshot chained right after `fill` can still show the unfiltered list. That's inconclusive, so take a fresh-call snapshot, which reopens the URL with `?q=` once the debounce has fired.
- The `Add` button's accessible name is exactly `Add`, and `hg` matches names exactly. In the project dialog, `Create` and `Save` are the submit buttons, and `Create project` opens the dialog.
- Next's route announcer is also an `alert`. Find form errors by their text.
- The duplicate-name error quotes the name as you typed it, not the stored one.
- `Delete` on an archived client can't be undone. If the client still has projects, the row shows `This client still has projects. Archive it instead, or move or delete its projects first.` Run it on a preview only.
- Archived clients don't appear in the project dialog's `Client` list. Editing a project whose client is archived shows `(archived client)`.
- Members can't change clients or projects, but they can add tags (`tags.md`). Don't carry this file's member rule over to tags.
- In Brightline, Nomad and Kestrel on :3200, the guard allows only the read-only steps here: the sidebar links, `fill` on the search boxes (no `--submit`) and captures. `Add`, `Rename …`, `More actions for …`, `Create project`, menu items and radios are refused with `customer workspace`. `More actions for …` is refused even though it only opens a menu.
