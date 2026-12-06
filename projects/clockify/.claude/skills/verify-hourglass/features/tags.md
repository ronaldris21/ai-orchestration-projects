# Tags

Tags label work that cuts across projects, such as meetings or bug fixes. Every workspace member can add a tag inline. Owners and admins can also rename, archive and restore tags. Names are unique per workspace, ignoring case, and trimmed. The list can be searched and filtered by status.

## Sub-features

- `tags-add` adds a tag inline, trimming spaces. A duplicate, ignoring case, shows an inline error. **Mutating.**
- `tags-rename` renames a tag in place (owner or admin). **Mutating.**
- `tags-search` filters tags by name as you type. Read-only.
- `tags-archive` archives a tag, finds it under `Show archived`, and restores it (owner or admin). **Mutating.**
- `tags-member` lets a member add tags but shows no rename or archive controls. **Mutating** (the add).

## How to get to it (user POV)

- Sidebar → `Tags` (`/tags`). The filter and search state live in the URL: `?status=archived|all` and `?q=<text>`.
- Picking tags on a time entry comes later (CLK-13, CLK-14). This file covers the Tags page only.

## Driving it with hg

Preconditions:

- The build has tags. `/tags` shows `Add new tag` (see the README's build table).
- Signed in as an owner or admin of a preview workspace or a sandbox. A fresh workspace shows `No tags yet`.
- `R=$(date +%s)` and `G=docs/pr-shots/verify/tags`.

Not run yet: the tags build (CLK-12) and `hg` haven't shared a preview. The commands follow the catalog recipes, which did run (`catalog.md`), and the labels in CLK-12's code and e2e test.

- **Add (`tags-add`).** Run `pnpm -s hg goto /tags --then fill --label "New tag name" --value "  verify-$R " --submit --then screenshot --path $G/tags-add-after.png --then snapshot --aria --path $G/tags-add-after.aria.yml`. Enter submits the add form, just like `Add`. The table has a row `verify-<R>` with the spaces trimmed.
- **Duplicate (`tags-add`).** Run `pnpm -s hg fill --label "New tag name" --value "VERIFY-$R" --submit --then snapshot --aria`. The snapshot has the alert `A tag named "VERIFY-<R>" already exists` and still one row.
- **Rename (`tags-rename`).** Run `pnpm -s hg reload --then click --role button --name "Rename verify-$R" --then fill --label "Tag name" --value "verify-$R-renamed" --submit --then snapshot --aria`. The row reads `verify-<R>-renamed`.
- **Search (`tags-search`).** Run `pnpm -s hg goto "/tags?q=zzz" --then snapshot --aria`. The list shows `No tags match "zzz"`. This is read-only.
- **Archive and restore (`tags-archive`).** Run `pnpm -s hg goto /tags --then click --role button --name "More actions for verify-$R-renamed" --then click --role menuitem --name "Archive" --then select --label "Filter tags by status" --option archived --then click --role button --name "More actions for verify-$R-renamed" --then click --role menuitem --name "Restore"`. A fresh `pnpm -s hg goto "/tags?status=archived" --then snapshot --aria` shows `No archived tags`.
- **Member (`tags-member`).** As a member (`team-roles.md` → `team-accept`), run `pnpm -s hg goto /tags --session member --then fill --label "New tag name" --value "member-$R" --submit --then snapshot --aria`. The tag is added. The row has no `Rename …` or `More actions for …` buttons.

## Gotchas

- Members **can** add tags. `docs/client-test-plans.md` (requester, admin) expects tags to be read-only for members, but the code allows adds and limits rename and archive to managers. Verify what the code does, and file the mismatch as a complaint for the PM. Don't weaken either check.
- Names are capped at 100 characters. The input stops typing at 100, so a longer name is cut silently instead of being rejected.
- Typed search can't be observed with `hg`, for the reason in `catalog.md`. Use `goto "/tags?q=…"`.
- The row menu is a popup rendered outside the table. Address `Archive` and `Restore` by role `menuitem`, in the same call that opened the menu.
- On a fresh preview there are no tags. Seeded tags exist only where CLK-17 or CLK-18 data is loaded.
- In customer workspaces on :3200, only `tags-search` runs. Adding (`--submit` or `Add`) is refused, even for the member persona who is allowed to add, so test that in a sandbox.
