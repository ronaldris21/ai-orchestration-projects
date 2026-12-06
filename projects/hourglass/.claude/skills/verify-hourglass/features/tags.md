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
- `HG_RUN` is set to your agent name (`../SKILL.md` → Launch). Recipes marked **writes** exit 2 without it.
- Signed in as an owner or admin of a workspace on a preview or :3100. A fresh workspace shows `No tags yet`.
- `R=$(date +%s)` and `G=docs/pr-shots/verify/tags`.

`tags-add`, the duplicate, a reload and `tags-search` (no match and a match) ran with the merged driver on a preview of `aa5a3b3`, with outputs, screenshots and ARIA files in `docs/pr-shots/verify/tags/` (`RUN-hg-aa5a3b3.md`). Rename, archive and restore ran earlier with `257c5e2` (`RUN-hg-257c5e2.md`) and were re-parsed against the merged driver. `tags-member` hasn't been driven.

- **Add (`tags-add`, writes).** Run `pnpm -s hg goto /tags --then fill --label "New tag name" --value "  verify-$R " --submit --then screenshot --path $G/tags-add-after.png --then snapshot --aria --path $G/tags-add-after.aria.yml`. Enter submits the add form, just like `Add`. The table has a row `verify-<R>` with the spaces trimmed.
- **Duplicate (`tags-add`, writes).** Run `pnpm -s hg fill --label "New tag name" --value "VERIFY-$R" --submit --then snapshot --aria --path $G/tags-add-duplicate.aria.yml`. The snapshot has the alert `A tag named "VERIFY-<R>" already exists` and still one row.
- **Rename (`tags-rename`, writes).** Run `pnpm -s hg reload --then click --role button --name "Rename verify-$R" --then fill --label "Tag name" --value "verify-$R-renamed" --submit --then snapshot --aria --path $G/tags-rename-after.aria.yml`. The row reads `verify-<R>-renamed`.
- **Search (`tags-search`, writes).** Run `pnpm -s hg goto /tags --then fill --label "Search tags" --value zzz --then snapshot --aria --path $G/tags-search-no-match.aria.yml`. The `url` ends in `?q=zzz`, and the list shows `No tags match "zzz"`. `hg` counts every `fill` as a write, so this needs `HG_RUN` and is refused on :3200 and in customer workspaces. To check it where `hg` can't type (:3200 or a customer workspace), open the filtered URL instead: `goto "/tags?q=zzz" --then snapshot --aria`. That is read-only.
- **Archive and restore (`tags-archive`, writes).** Run `pnpm -s hg goto /tags --then click --role button --name "More actions for verify-$R-renamed" --then click --role menuitem --name "Archive" --then select --label "Filter tags by status" --option archived --then snapshot --aria --path $G/tags-archive-archived.aria.yml`. The `url` ends in `?status=archived`, and the row is listed without a `Rename …` button. Then run `pnpm -s hg click --role button --name "More actions for verify-$R-renamed" --then click --role menuitem --name "Restore" --then select --label "Filter tags by status" --option active --then snapshot --aria --path $G/tags-archive-restored.aria.yml`, which shows the row active again with its `Rename …` button.
- **Member (`tags-member`, writes).** As a member (`team-roles.md` → `team-accept`), run `pnpm -s hg goto /tags --session member --then fill --label "New tag name" --value "member-$R" --submit --then snapshot --aria`. The tag is added. The row has no `Rename …` or `More actions for …` buttons.

## Gotchas

- Members **can** add tags. `docs/client-test-plans.md` (requester, admin) expects tags to be read-only for members, but the code allows adds and limits rename and archive to managers. Verify what the code does, and file the mismatch as a complaint for the PM. Don't weaken either check.
- Names are capped at 100 characters. The input stops typing at 100, so a longer name is cut silently instead of being rejected.
- The row menu is a popup rendered outside the table. Address `Archive` and `Restore` by role `menuitem`, in the same call that opened the menu.
- On a fresh preview there are no tags. Seeded tags exist only where CLK-17 or CLK-18 data is loaded.
- On :3200, only `tags-search` runs, and only through the URL: `goto "/tags?q=…"`, then `snapshot`. Any `fill` or `select`, and adding (`--submit` or `Add`), is refused with `production (:3200) is read-only for hg`, even for the member persona who is allowed to add, so test that on a preview or :3100.
