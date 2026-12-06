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

- **Open Tags.** Run `pnpm -s hg click --role link --name "Tags"`. The heading is `Tags`, and a fresh workspace shows `No tags yet`.
- **Add (`tags-add`).** Run `pnpm -s hg fill --label "New tag name" --value "  verify-<run> "`, then `pnpm -s hg click --role button --name "Add"`. The `Tags` table gains a row `verify-<run>` with the spaces trimmed, and the field is empty again.
- **Duplicate (`tags-add`).** Add `VERIFY-<run>`. An alert reads `A tag named "VERIFY-<run>" already exists`, and the row count doesn't change.
- **Rename (`tags-rename`).** Run `pnpm -s hg click --role button --name "Rename verify-<run>"`, `pnpm -s hg fill --label "Tag name" --value "verify-<run>-renamed"` and `pnpm -s hg click --role button --name "Save name"`. The row reads `verify-<run>-renamed`.
- **Search (`tags-search`).** Run `pnpm -s hg fill --label "Search tags" --value "zzz"`. After about 250 ms the list shows `No tags match "zzz"`. Clear it with `--value ""`.
- **Archive and restore (`tags-archive`).** Run `pnpm -s hg click --role button --name "More actions for verify-<run>-renamed"`, then `pnpm -s hg click --role menuitem --name "Archive"`. The list shows `No tags yet`, or loses the row. Set `Filter tags by status` to `Show archived`, open `More actions for …` again, and click menuitem `Restore`. The archived list then shows `No archived tags`.
- **Member (`tags-member`).** As a member, add a tag the same way. It's added. The row has no `Rename …` or `More actions for …` buttons.
- **Proof.** Capture before and after each change: `pnpm -s hg screenshot docs/pr-shots/verify/tags/<id>-<step>.png` and `pnpm -s hg snapshot --aria > docs/pr-shots/verify/tags/<id>-<step>.aria.json`. Navigate away and back, then capture once more for persistence.

## Gotchas

- Members **can** add tags. `docs/client-test-plans.md` (requester, admin) expects tags to be read-only for members, but the code allows adds and limits rename and archive to managers. Verify what the code does, and file the mismatch as a complaint for the PM. Don't weaken either check.
- Names are capped at 100 characters. The input stops typing at 100, so a longer name is cut silently instead of being rejected.
- `Filter tags by status` is a native `<select>`. Without an `hg select` command, `tags-archive`'s archived view is not drivable. The archive step itself is, because the row leaves the active list.
- The row menu is a popup rendered outside the table. Address `Archive` and `Restore` by role `menuitem`, not inside the row.
- On a fresh preview there are no tags. Seeded tags exist only where CLK-17 or CLK-18 data is loaded.
- Everything here except `tags-search` is mutating. In customer workspaces on :3200, the `hg` guard refuses even the search box and the sidebar link, so do these checks in a sandbox.
