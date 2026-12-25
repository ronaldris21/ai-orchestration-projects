# Screen spec: Clients, Projects, Tags, Team and Settings

Group 2 of `direction.md` section 10. Ticket CLK-64 ([CLOCK-67](https://ronaldris.atlassian.net/browse/CLOCK-67)). Depends on CLK-63 (merged: tokens, primitives, `PageContainer`, `EmptyState bordered`) and CLK-116 (loading skeletons and the pending spinner; not merged yet). Inherits [`tracker.md`](tracker.md): where this file and `direction.md` disagree, this file wins for layout and tokens stay in the direction.

**Before** (everything below is `origin/dev` at 9ea4a29, `pnpm pipeline preview`, same data on every shot; names are `<screen>-<state>-<theme>-<width>.png`): [`before/dev/`](before/dev/). The oldest 1440 shots (before CLK-63) are still in [`before/`](before/). The committed pixel baselines are `tests/e2e/visual/__screenshots__/darwin/{clients,projects,tags,team}-{light,dark}.png`. **After**: `docs/pr-shots/CLK-64/<state>-<theme>-<width>.png`.

## 1. What is wrong today (measured on dev, `before/dev/`)

1. **Three pages, three implementations.** Clients uses `Input`/`Table`; Tags hand-rolls `<input>`, `<table>` and a raw `Menu.Item` (the focus-ring gap the CLK-63 reviewer flagged, `tags-view.tsx` near line 258); Projects has a boxed "FILTER" bar the other two lack; Team uses neither. The status filter reads "Show active" on two pages and "Active" on the third. The debounce-and-URL code is copied three times.
2. **The old look survives the new tokens.** Cards use `bg-background`, so on light they are the page colour, not white (`before/dev/clients-light-1440.png`), and on dark they are darker than the page. Headers are small uppercase with tracking (direction section 3 forbids it). A grey strip above every table repeats the page title ("Clients" under "Clients"). Focus on the three filter selects and on Tags' hand-rolled fields still uses the old `ring-3 ring-ring/50` glow. The project dialog error block is `bg-destructive/10 text-destructive`: **4.29:1 in dark, a fail** (measured, section 9).
3. **It breaks below 1024.** At 375 the Projects table cuts "Billable" in half and pushes Edit and More actions off the right edge, so a phone user cannot reach them without scrolling the card sideways (`before/dev/projects-light-375.png`). The Team members table loses its Role column and the email is cut off (`team-light-375.png`). The toolbars and add forms switch on `sm:` and `md:`, which tracker.md section 1 rules out.
4. **Team.** Role badges: Admin is `bg-primary/15 text-primary`, **4.06:1 in dark, a fail**. "Save" and "Remove" are two bare buttons with the same weight; Remove asks with the browser's `confirm()`, which ignores the theme. A role change succeeds silently. The pending invite shows a raw token with no hint what it is.
5. **Project dialog.** Twelve swatches wrap to 11 + 1 (`before/dev/project-dialog-create-light-1440.png`). The white check on amber, lime, green, cyan, teal and orange is 2.9 to 3.7:1. The client and name fields sit side by side, so Project name is 198px wide, under the 240px rule.
6. **Settings.** The "General" nav is a lone bordered pill; the edit form loses its visible label.

## 2. Frame, shared parts and files

All five pages: `PageContainer` and `PageHeader` from `components/layout/page.tsx` (replace each page's own `mx-auto flex ... p-4 sm:p-6` div; padding becomes 16/24px on `md:`). One `h1`. Header actions: Projects has "Create project" (`Button size=lg`, Plus icon); Clients, Tags and Team have none.

New or extracted parts. Names are suggestions; the rules are not. They live in `src/components/ui/` (generic) and `src/components/catalog/` (Clients, Projects, Tags only):

| Part | Rules |
|---|---|
| `Badge` (`ui/badge.tsx`) | 12px/500, `rounded-full px-2 py-0.5`, never wraps. Variants and their measured pairs (section 9): `neutral` = `muted` fill + `muted-foreground`; `accent` = `accent` + `accent-foreground`; `primary` = `primary` + `primary-foreground`. Replaces the three hand-written `rounded bg-muted px-1.5` chips and the role badge classes. |
| `ConfirmDialog` (`ui/confirm-dialog.tsx`) | `Dialog`, `max-w-sm`. Title 16/600, one muted sentence, footer right-aligned: Cancel (ghost) then the confirm button (`destructive-solid`, verb label). Initial focus on **Cancel**. Esc and the backdrop cancel. Focus returns to the control that opened it. While the action runs, the confirm button shows the CLK-116 spinner, keeps its width, `aria-busy` on the dialog. A server refusal renders as `FormError` inside the dialog and the dialog stays open. |
| `CatalogToolbar`, `StatusFilter`, `SearchField` | Section 3.2. `useListFilters` takes over the status and debounced-search code that is copied in `clients-view`, `projects-view` and `tags-view` (URL stays the source of truth: `?status=`, `?q=`, 250ms debounce, no scroll). Behavior is unchanged; this also lowers the jscpd clone count, which `pnpm quality` only lets fall. |
| `RowActions` | Section 3.4. |
| `InlineNameForm` | The rename form shared by Clients and Tags (section 3.5). |
| `FormError` (exists) | Gains an optional `testId` prop (default `form-error`) so the project dialog keeps `project-form-error`. |

`touches` in the ticket lacks `src/components/ui/` and `src/components/catalog/` (new files, no overlap with CLK-65). The orchestrator should add them before assigning.

## 3. The catalog pattern (Clients, Projects, Tags)

Order, top to bottom: `PageHeader`, toolbar, read-only note (if any), table card.

### 3.1 Table card

`rounded-lg border bg-card shadow-xs`, `overflow-hidden`, **`@container`**. No title strip above the header row (the page `h1` already names it). `Table` primitive as it is: header `bg-muted/50`, 12px sentence-case labels in `muted-foreground`, rows 44px (`h-11`), `border-b` rules, hover `accent/50`. Cells use `px-4`. `table-fixed`; widths go on the `TableHead`s so long names truncate instead of widening the page: a name is `block truncate` with `title={name}`.

| Screen | Columns (>= card width threshold) | Narrow (below the threshold) |
|---|---|---|
| Clients | Name · actions (96px, right) | same |
| Tags | Name · actions (96px, right) | same |
| Projects | Name (colour dot + name) · Client (28%) · Billable (120px) · actions (96px). Threshold `@[580px]` (180+160+110+88 plus 24, tracker.md section 1) | Client and Billable cells and headers are `hidden @[580px]:table-cell`; under the name a second line, `text-xs text-muted-foreground`, reads "Alder & Pine · Billable" (`@[580px]:hidden`; "No client" when empty; "Non-billable"). Actions stay on the row, so nothing is off-screen. |

Rules for cells:
- Name: 14px/500. Archived items (only when the filter is "All") get `Badge neutral` "Archived" after the name.
- Client: `muted-foreground`; empty is "No client" (today an em dash, which a screen reader reads as nothing).
- Billable: the text "Billable" or "Non-billable" exactly as today (`foreground` for Billable, `muted-foreground` for Non-billable). No colour-only signal.
- Project dot: 10px, `rounded-full`, `aria-hidden`, always next to the name (direction section 2). `data-testid="project-color"` and `data-color` stay.

### 3.2 Toolbar

`@container`, `flex flex-wrap items-start justify-between gap-3`. DOM order is the tab order: status filter, search, then the add form (Clients and Tags only).

| Part | Spec |
|---|---|
| Status filter | Native `<select>` through `NativeSelect` (`border-input`, 36px, new ring). `aria-label` "Filter clients by status" / "Filter projects by status" / "Filter tags by status" stay. Options read **Active, Archived, All** on all three pages (values unchanged: `active`, `archived`, `all`). `w-full @[480px]:w-36`. The "FILTER" caption and the bordered bar go. |
| Search | `type=search`, magnifier 16px inside the field (`pl-9`), placeholder **"Search by name"** on all three (Projects says "Find by name" today), `aria-label` "Search clients" etc. unchanged. `min-w-60 flex-1 basis-60`, `@[740px]:max-w-72`. |
| Add form (Clients, Tags) | `flex gap-2`, `w-full @[740px]:w-auto`. Input `min-w-60 flex-1 @[740px]:w-64`, placeholder "Add new client" / "Add new tag", label "New client name" / "New tag name" stay. Button "Add" (`Button`, 36px; while pending it is `disabled`, shows the CLK-116 spinner, keeps its width and the form gets `aria-busy`). Validation message under the form: `text-xs text-destructive`, `role=alert`, `aria-describedby` and `aria-invalid` on the input (today the text is 14px). |
| Visible for | Add form: every role that can add (Clients: owners and admins; Tags: everyone, as today). |

At 375 the toolbar is three full-width rows (select, search, add). At 768 (card about 496px) the select and search share a row and the add form takes the next. From a card width of 740px it is one row, add form on the right (the first draft said 760px, which left 1024, a 752px card, on two rows).

### 3.3 Read-only note

Members cannot change clients or projects. One line under the toolbar, `text-sm text-muted-foreground`, exact copy kept: "Only workspace owners and admins can add or change clients." (asserted by e2e), "Only workspace owners and admins can create or change projects.", and for Tags (new, because members see no row actions and nothing says why) "Only workspace owners and admins can rename or archive tags." No actions column for read-only users.

### 3.4 Row actions

`RowActions`, right-aligned, 8px gap, both 32px ghost icon buttons (`size=icon`):
1. Pencil: `aria-label` "Rename {name}" (Clients, Tags) or "Edit {name}" (Projects); hidden on archived rows. Icon `muted-foreground`, `foreground` on hover.
2. More (three dots): `aria-label` "More actions for {name}". Opens the shared `DropdownMenu` (never a raw `Menu.Root`; this removes the fill-only highlight on Tags). Items: **Archive** (active rows); **Restore** and **Delete** (archived rows; Delete is `variant=destructive`, after a separator). Projects keeps Edit in the menu too, as today.
3. Delete opens `ConfirmDialog`: title `Delete "{name}" permanently?`, text "This can't be undone.", confirm button "Delete client" (`destructive-solid`). It replaces `window.confirm` (see section 8 for the e2e lines this touches).
4. Archive and Restore stay immediate (reversible, no confirm). The row leaves the list; that is the feedback. Do not add a toast here (no shared toast yet; see follow-ups).

Menu items use the inset focus ring already in `dropdown-menu.tsx`. After the menu closes, focus returns to the More button.

### 3.5 Inline rename (Clients and Tags)

The name cell becomes a form (`InlineNameForm`): `Input` `h-8` (32px, allowed inside a table), `min-w-60 max-w-sm`, then Save (check icon, `aria-label` "Save name") and Cancel (x icon, `aria-label` "Cancel rename"), both 32px ghost. Autofocus and select-all on open; Enter saves; Esc cancels; saving an unchanged name just closes. Row height stays 44px. An error shows under the input (`text-xs text-destructive`, `role=alert`, `aria-invalid`, `aria-describedby`); it adds one line to this row only and the input keeps the user's text. **Focus returns to the pencil button on save and on cancel** (today it is lost).

### 3.6 Projects dialog (create and edit)

`Dialog`, widened to `max-w-lg` (512px) and `max-h-[calc(100dvh-2rem)] overflow-y-auto` so a 667px-high phone can scroll it. The content is its own `@container`. Titles stay "Create new project" / "Edit project" (e2e asserts the heading).

| Row | Spec |
|---|---|
| Project name | Full width, `Input`, autofocus, placeholder "Enter project name". |
| Client | Full width `NativeSelect`. Options: "No client", the clients, "+ Create client" (text unchanged: e2e selects it by label). An archived client keeps its "(archived client)" option. |
| New client (when chosen) | A `rounded-lg bg-muted/50 p-3` panel under the select: label "New client name", `Input` (Enter adds), "Add client" outline button with a Plus icon. Stacks below `@[440px]`. |
| Color | `fieldset` with the `legend` "Color" and, on the same line, the chosen colour's name in `text-xs text-muted-foreground` ("Blue"), so colour is never the only way to tell them apart. Twelve 28px swatches in `grid grid-cols-6 gap-3` and `@[440px]:grid-cols-12 @[440px]:gap-2` (one row at 512px, two even rows of six on a phone). `role=radiogroup` with roving tabindex: Tab enters on the selected swatch, arrows move and select, Home and End jump. Each swatch keeps `role=radio`, `aria-checked`, `aria-label` (the colour name; e2e clicks "Green") and gets `title`. Selected: a check in the swatch's **ink** colour, plus `ring-2 ring-foreground ring-offset-2 ring-offset-popover`. Focus-visible: `ring-ring` replaces the ring colour. Ink is white on blue, red, pink, purple, indigo and slate and near-black (`#0b0f10`) on cyan, teal, green, lime, amber and orange (every pair at least 4.5:1, section 9). Put `PROJECT_COLOR_INK` next to `PROJECT_COLORS` and test it. |
| Billable | The native checkbox in a 36px-high label row, `accent-primary`, text "Billable by default" (e2e), helper `text-xs text-muted-foreground` under it: "New time entries on this project start as billable." |
| Error | `FormError` with `testId="project-form-error"` (e2e), placed above the buttons, `aria-describedby` on the field named by `error.field`. The tinted `bg-destructive/10` block is removed. |
| Footer | `border-t pt-4`, right-aligned: Cancel (ghost), Create / Save (default). Pending: spinner in the button, same width, `aria-busy` on the form. |

Focus is trapped, Esc closes, focus returns to "Create project" or to the row's pencil.

## 4. Team

Order: `PageHeader`, read-only note (members), invite card (owners and admins), Members, Pending invites.

### 4.1 Invite card

`rounded-lg border bg-card p-5 shadow-xs`, `@container`. A grid of labelled fields: Email (label "Add new member", e2e), Role (label "Role", `NativeSelect`, 140px), button "Invite" (`Button size=lg`, aligned to the field row, 96px). At `@[640px]` and up it is one row (email `1fr`, role, button; labels above, button bottom-aligned); below, three stacked full-width rows. Email `min-w-60`. Helper under the grid, `text-xs text-muted-foreground`: "Admins manage clients, projects, tags and the team. Members track time." Errors: `FormError` under the helper.

Success (`role=status`, replaces the `bg-primary/10` block): `rounded-md border bg-card p-3`, a 16px `success` check icon with the server's sentence ("Invite created. Share the link below."), then the link in `<code data-testid="invite-link">` (`bg-muted rounded-md px-2 py-1.5 text-xs break-all select-all`). **Nothing else may sit inside the `invite-link` element**: e2e reads its text as the URL. A "Copy link" button is a follow-up (new behavior).

### 4.2 Members and pending invites

Both are `ul` lists in a card (`rounded-lg border bg-card shadow-xs`, `divide-y`, `@container`), each under an `h2` outside the card in the tracker pattern: "Members" (16/600) with a muted count on the right ("1 member", "3 members"), "Pending invites" the same ("2 invites"). The grey strip headers go. Pending invites render only when the viewer manages the team and the list is not empty (as today).

A list, not a table, for the reason tracker.md uses for entry rows: one row has to re-flow at three widths and carry its own controls. Each `li` is `px-4 py-3`; `data-testid` `member-row` and `invite-row` stay; `data-testid="role-badge"` stays on the badge.

Member row:

| Card width | Layout |
|---|---|
| `@[880px]` and up | One row, grid `minmax(0,1.2fr) minmax(0,1.6fr) 6rem auto`: name ("(you)" in `muted-foreground`, text kept), email (`muted-foreground`, truncate with `title`), `Badge`, actions. A decorative column header row above (`aria-hidden`, 12px muted: Name, Email, Role) is allowed. |
| below | Line 1: name, "(you)", then the badge. Line 2: email, truncated. Line 3 (managers): actions, left aligned, wrapping. |

Role badges: Owner `primary`, Admin `accent`, Member `neutral`. Text labels are always present.

Actions (shown for managers on rows that are not the owner and not the viewer, as today), in one `flex flex-wrap items-center gap-2` group: Role `NativeSelect` (`h-8`, `aria-label` "Role for {name}", `key={role}` kept so it remounts with the saved role) + **Save** (`Button variant=outline size=sm`) · a 16px gap · **Remove** (`Button variant=destructive size=sm`, `aria-label` "Remove {name}"). A role change shows `role=status` text "Role updated." (`text-xs text-success`, check icon) on the row; the next action clears it. Errors: `text-xs text-destructive`, now `role=alert`. Pending: spinner in the pressed button, width kept, `aria-busy` on the row.

Remove opens `ConfirmDialog`: title "Remove {name}?", text "They will lose access to {workspace name}. You can invite them again later.", confirm "Remove member" (`destructive-solid`). It replaces `confirm()`.

Pending invite row: `@[640px]` and up, one row: email (500) · `Badge` · link (`code`, `min-w-0 flex-1 truncate`, `select-all`, `title` = full link) · Revoke (`Button variant=destructive size=sm`, immediate as today). Below: line 1 email and badge with Revoke on the right, line 2 the link, full width.

## 5. Settings (`/settings`)

`PageHeader` "Settings". Two columns from a container width of 720px: the section nav (`w-48`, `aria-label` "Settings sections", the single item "General" styled as the sidebar's active item: `accent` fill, `aria-current=page`) and the content; below that the nav is a row above the content. Content: `h2` "Workspace" (16/600), then one card (`rounded-lg border bg-card p-5 shadow-xs`): a 48px `rounded-lg bg-primary text-primary-foreground` initials tile (kept), then "Workspace name" (12px muted) over the name (`text-lg font-semibold`, truncate, `data-testid="settings-workspace-name"`), and an outline "Edit" button for managers. Editing: the card shows a visible `Label` "Workspace name" over an `Input` (`min-w-60 max-w-sm`, autofocus, `aria-label` kept), Save (default) and Cancel (ghost); an error under the input (`text-xs text-destructive`, `role=alert`, `aria-invalid`); pending spinner. Esc cancels and focus returns to Edit. Non-managers see the existing sentence under the card.

## 6. States (all five pages)

| State | Look | Copy |
|---|---|---|
| Empty, first run | `EmptyState bordered` in place of the table card: title, one sentence, one action. The action of Clients and Tags focuses the add field ("Add your first client" / "Add your first tag"); Projects opens the dialog ("Create your first project", exists). No dashed box, no icon disc (the Tags tag-icon circle goes). Test ids `clients-empty`, `tags-empty`, `projects-empty` stay on the block. | Clients: "No clients yet" / "Add the people or companies you work for, then group projects under them." Tags: "No tags yet" / "Tags label work that cuts across projects, like meetings or bug fixes." Projects: "No projects yet" / "Projects group your time entries, optionally under a client." Read-only (Clients, Projects): "An owner or admin of this workspace can add clients." / "...can create projects.", no action. Tags has no read-only variant: members can add tags. |
| Empty, search | Same block, action "Clear search" (outline; clears `q`, keeps the filter). Under the "Active" filter, "archived list" is a link to the same search among the archived; it keeps every other parameter of the list. | `No clients match "{q}"` / "Try a different name, or check the archived list." under "Active", "Try a different name." under "Archived" and "All" (`No projects match`, `No tags match`) |
| Empty, archived | Same block, no action. | "No archived clients" / "Clients you archive show up here, and you can restore them at any time." (`projects`, `tags`) |
| Loading | CLK-116's `loading.tsx` per route: real `PageHeader` title, toolbar blocks (36px), card with five 44px rows in `muted`. Static under reduced motion. Do not build a second skeleton. | none |
| Pending | Row `aria-busy`; the pressed control shows the CLK-116 spinner and keeps its width. The row is not faded (opacity would lower the text contrast). | none |
| Error | Field: under the field. Row: under the row's text. Form: `FormError`. Never a raw code. | Server messages are kept as they are; the generic fallback is "Couldn't save that. Check your connection and try again." |
| Disabled | Controls a role cannot use are not rendered, and the read-only note says why (3.3). Buttons that are pending are `disabled`. | none |
| Focus | Solid 2px `--ring` with 2px offset on every control (the primitives already do this); menu items inset. The `field` class strings in `tags-view.tsx` (`ring-3 ring-ring/50`) are deleted with the hand-rolled inputs. | none |

## 7. Responsive

Check 1440, 1024, 768 and 375, light and dark (tracker.md section 5 criteria apply). Page-level only: the `md:` frame padding. Everything else is a container query on the card, toolbar or dialog:

| Width | Card (about) | Expect |
|---|---|---|
| 1440 | 1104 | Toolbar one row; Projects shows all columns; Team rows are single-line (`@[880px]`). |
| 1024 | 752 | Toolbar one row; Projects all columns; Team rows are two-to-three line (below `@[880px]`). |
| 768 | 496 | Select and search on one row, add form below; Projects second-line layout; Team three-line rows. |
| 375 | 343 | Three full-width toolbar rows; actions still on the row; the project dialog scrolls and the swatches form two rows of six. No horizontal page scroll (`narrow-viewport.spec.ts`). |

## 8. What must not change (e2e selectors) and what does

Unchanged: every `aria-label` and `getByLabel` in section 3 to 5 ("New client name", "Search clients", "Filter clients by status", "Client name", "Rename X", "Edit X", "More actions for X", "Save name", "Cancel rename", "Add new member", "Role", "Role for X", "Remove X", "Workspace name", "Project name", "Billable by default"), the button names ("Add", "Invite", "Save", "Archive", "Restore", "Create", "Add client", "Edit", "Create project"), the test ids (`client-row`, `project-row`, `tag-row`, `member-row`, `invite-row`, `invite-link`, `role-badge`, `form-error`, `project-form-error`, `project-color`, `*-empty`, `settings-workspace-name`), the select option values, and the read-only sentence for clients.

Changed on purpose, and the PR must say so: (a) `window.confirm` becomes `ConfirmDialog`: `tests/e2e/team.spec.ts:44` (`page.once("dialog", ...)`) and any client-delete step now click "Remove member" / "Delete client" inside `getByRole("dialog")`; (b) visible filter-option text ("Show active" becomes "Active"); the specs select by value, so nothing else moves. If the orchestrator would rather keep `confirm()` in this ticket, drop section 3.4 item 3 and 4.2's Remove dialog and file the dialog as its own ticket; nothing else here depends on it.

## 9. Contrast, measured

Method as `direction.md` (`node docs/design/contrast.mjs` plus the scratch composites below; same OKLCH tokens). Needs 4.5 for text, 3 for controls and focus.

| Pair | Light | Dark | Result |
|---|---|---|---|
| Owner badge: `primary-foreground` on `primary` | 5.38 | 9.42 | pass |
| Admin badge: `accent-foreground` on `accent` (replaces `primary` on `primary/15`: 4.85 light, **4.06 dark**) | 9.91 | 12.02 | pass |
| Member badge and "Archived": `muted-foreground` on `muted` | 5.45 | 6.96 | pass |
| Header labels: `muted-foreground` on `muted/50` over card | 5.83 | 7.40 | pass |
| Row hover: `muted-foreground` on `accent/50` over card | 5.77 | 6.72 | pass |
| Error text on card, `destructive` | 5.89 | 6.75 | pass |
| Error text on `destructive/10` (the old project-dialog block) | 5.40 | **4.29** | removed |
| "Role updated." `success` on card | 6.74 | 8.88 | pass |
| Control border on dialog, `input` on `popover` | 3.62 | 3.60 | pass |
| Selected-swatch ring, `foreground` on `popover` | 17.65 | 14.81 | pass |
| Swatch check ink on its colour (white or near-black, whichever is higher) | blue 5.17, red 4.83, pink 4.60, purple 5.38, indigo 6.29, slate 7.58 (white); cyan 5.70, teal 5.61, green 6.37, lime 6.80, amber 7.15, orange 5.90 (near-black) | same | pass |

Project colours are user data, so the 3:1 rule for the dot against the card does not apply (amber is 2.94 on white, slate 2.38 on the dark card); the dot always sits next to the project name, and the swatch picker names the chosen colour in text. Record that exception, and re-run the numbers if `PROJECT_COLORS` changes.

## 10. Acceptance criteria (add to CLK-64)

- [ ] Spec: `docs/design/catalog-and-team.md` followed; the five pages use `PageContainer`/`PageHeader`, `bg-card` cards, no uppercase headers and no title strip above a table.
- [ ] Clients, Projects and Tags share the toolbar, filter code and row actions; Tags has no hand-rolled `<input>`, `<table>` or raw `Menu` left (`focus-ring.test.ts` extended to `src/app/**` and to fail a control with `outline-none` and no focus variant, per the CLK-63 follow-up).
- [ ] At 1440, 1024, 768 and 375, light and dark: no horizontal page scroll, nothing clipped, row actions reachable at 375, free-text inputs at least 240px, no truncated text where a second line fits.
- [ ] Every multi-column layout switches on `lg:` or an `@container`; none on `sm:` or `md:` (other than the frame padding).
- [ ] States of section 6 exist and are shown in the after shots: empty (first run, search, archived), loading (after CLK-116), row editing, row error, project dialog (create, edit, error), both confirm dialogs, read-only member view, focus on a row action and on a swatch.
- [ ] `PROJECT_COLOR_INK` has a unit test: every ink is at least 4.5:1 on its colour.
- [ ] Section 9 pairs measured again for any colour the build adds; `pnpm test:unit` theme-contrast stays green.
- [ ] Section 8: only the listed e2e lines change, and the PR names them.
- [ ] After screenshots in `docs/pr-shots/CLK-64/`, named `<state>-<theme>-<width>.png`, side by side with `before/dev/` in the PR; `pnpm test:visual:update` committed for clients, projects, tags and team.

## 11. Alternatives rejected

- **One boxed toolbar card on every page** (Projects today): a card around three controls adds a third border level above the table. Dropped for a bare toolbar on all three.
- **A dialog for "Add client" and "Add tag"**: one more click for the most frequent action on those pages, and it rewrites two e2e specs. Kept the inline field.
- **Tabs or a segmented control for Active, Archived, All**: more discoverable, but the e2e specs drive a native select by its label, and the archived view is rare. Kept the select.
- **A table for Team members**: the semantics are better, but a row that must re-flow into three lines and carry a select and two buttons cannot do that in a table without `display: grid` hacks that break the table role. A list does it with plain CSS.
- **Row actions only in the three-dot menu**: tidier, but hides Rename and Edit, the second most used action. Kept the pencil plus the menu.
- **"Change role" as a dialog instead of a select and Save on the row**: safer against slips, but two clicks for a rare action and a selector change. Kept the row control; Remove is the only destructive step and has the dialog.
- **A shared toast for "Saved" and "Role updated."**: the tracker has one inline in `timer-bar.tsx`. Extracting it is its own change, and CLK-65 needs it too, so parallel work would collide. Inline `role=status` text for now.

## 12. Follow-ups for the PM (not in this ticket)

1. **Copy invite link** button next to the link (new behavior, needs clipboard handling and a test).
2. **Shared toast** extracted from `timer-bar.tsx` (CLK-65's "Profile saved." and this ticket's "Role updated." can then move to it).
3. **Visual baselines** for Settings, project dialog and the confirm dialogs at 375 (the suite covers only 1440 and only four of these screens).
4. Project, client and tag **usage counts** in the lists (needs data; no design decision is blocked on it).
5. `buttonVariants` returns un-merged classes: wrap it in `cn()` at the source (see `auth-profile.md` section 1, item 5: the outline link button without a border).
