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
- `R=$(date +%s)` and `D=docs/pr-shots/verify/tags`.

- **Open Tags.** Run `pnpm -s hg click --role link --name "Tags" --then snapshot --aria`. The heading is `Tags`, and a fresh workspace shows `No tags yet`.
- **Add (`tags-add`).** Run `pnpm -s hg fill --label "New tag name" --value "  verify-$R " --submit`. Enter submits the add form, just like `Add`. A fresh call, `pnpm -s hg screenshot --path $D/tags-add-after.png --then snapshot --aria --path $D/tags-add-after.aria.yml`, shows a row `verify-<R>` with the spaces trimmed.
- **Duplicate (`tags-add`).** Run `pnpm -s hg fill --label "New tag name" --value "VERIFY-$R" --submit --then snapshot --aria`. The same call's snapshot has the alert `A tag named "VERIFY-<R>" already exists`. If it isn't there yet, the result is inconclusive. A fresh call still shows one row.
- **Rename (`tags-rename`).** Run `pnpm -s hg click --role button --name "Rename verify-$R" --then fill --label "Tag name" --value "verify-$R-renamed" --submit`. A fresh-call snapshot has the row `verify-<R>-renamed`.
- **Search (`tags-search`).** Run `pnpm -s hg fill --label "Search tags" --value "zzz" --then snapshot --aria`. After the 250 ms debounce, the list shows `No tags match "zzz"`. This is read-only. If the list isn't filtered yet, a fresh-call snapshot is the check.
- **Archive (`tags-archive`).** Run `pnpm -s hg click --role button --name "More actions for verify-$R-renamed" --then click --role menuitem --name "Archive"`. A fresh-call snapshot no longer has the row.
- **Member (`tags-member`).** As a member in a sandbox, run the **Add** step. The tag is added. The row has no `Rename …` or `More actions for …` buttons.
- **Not drivable with `hg` at `cffdc88`:** the archived view and `Restore`, because `Filter tags by status` is a `<select>` and there's no `goto` for `?status=archived`. Report these as not driven.

## Gotchas

- Members **can** add tags. `docs/client-test-plans.md` (requester, admin) expects tags to be read-only for members, but the code allows adds and limits rename and archive to managers. Verify what the code does, and file the mismatch as a complaint for the PM. Don't weaken either check.
- Names are capped at 100 characters. The input stops typing at 100, so a longer name is cut silently instead of being rejected.
- `fill … --submit` counts as mutating, and so does `Add`. A `fill` without `--submit` only types, and nothing is saved until a submit.
- The row menu is a popup rendered outside the table. Address `Archive` and `Restore` by role `menuitem`, in the same call that opened the menu. The menu is gone in the next call.
- On a fresh preview there are no tags. Seeded tags exist only where CLK-17 or CLK-18 data is loaded.
- In customer workspaces on :3200, only `tags-search` runs: the `Tags` link, then `fill --label "Search tags"` with no `--submit`. Adding is refused there, even for the member persona who is allowed to add, so test that in a sandbox.
