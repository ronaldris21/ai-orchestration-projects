# Screen spec: app shell and tracker

Group 1 of `direction.md` section 10. Ticket CLK-63 (Jira CLOCK-66). Written after the fact from the implementation approved at PR #95, so CLK-64, CLK-65 and CLK-100 inherit what was learned. Where this file and `direction.md` disagree, this file wins for layout; tokens stay in the direction.

Before: [`before/tracker-empty-*.png`](before/), [`before/tracker-*.png`](before/). After (light and dark at 1440, 1024, 768, 375): `docs/pr-shots/CLK-63/design-review-2/<state>-<theme>-<width>.png`, plus the committed 1440 baselines in `tests/e2e/visual/__screenshots__/darwin/`.

## 1. The rule that came out of this review

**The content column is not the viewport.** At 768 the 224px sidebar leaves about 500px; at 1024 about 750px; the page padding takes 32 to 48 more. A `sm:` (640px) or `md:` breakpoint measures the window, so it fires when the column is still far too narrow. The first CLK-63 build did exactly that and the Description input shrank to 90px at 768.

- **Multi-column rows, bars and filter bars switch on `lg:` (1024) or on an `@container`, never on `sm:` or `md:`.** Prefer `@container`: the component then behaves in a sidebar, in a sheet and in a dialog without knowing which one it is in.
- Put `@container` on the element whose width the layout depends on (the bar, the list card), not on the page.
- Container thresholds are the width the single-row layout needs, not a device size: timer bar `@[880px]`, manual bar `@[1100px]`, entry row `@[560px]`. Add up the minimum widths of the controls plus gaps, add 24px, round up. The manual bar is the one exception: the content column is at most 1104px, less than that sum, so its single row starts at 1100px and lets Description go to 160px.
- Every input that carries free text has `min-w-60` (240px) and wraps to its own full-width row before it shrinks below that (except in the manual bar's single row, above).
- Only viewport-level chrome (the sidebar becoming a sheet at `md:`, page padding 16/24px, the top bar) uses viewport breakpoints.
- Check at 1440, 1024, 768 and 375, light and dark. Done means: no horizontal page scroll, nothing clipped, Description at least 240px wide, no truncated text where the full text fits on a second line.

## 2. Shell

| Part | Spec |
|---|---|
| Top bar | 56px (`h-14`), `bg-card`, bottom border. Left: menu button (sheet below `md`, sidebar collapse from `md`), logo, workspace name (from `sm`, separated by a divider; below `sm` it is at the top of the navigation sheet). Right: theme, account. |
| Sidebar | 224px (64px collapsed), `bg-sidebar`, from `md`. Sections Analyze and Manage as 12px uppercase labels. Active item `accent`-tinted with a primary icon. Below `md` the same list is a `Sheet` opened by the menu button. |
| Page frame | `PageContainer` (`components/layout/page.tsx`): `max-w-6xl`, centered, 16px padding below `md`, 24px from `md`, 24px gap between blocks. `PageHeader`: the page's only `h1` (24px/600), primary action on the right, `min-h-10`. |
| Neutral folder | `components/layout/` is for frames any route may use, including `(marketing)` pages. `components/shell/` is only for the signed-in chrome. |

Known gaps, tracked as tickets, not blockers: no skip-to-content link; the account and workspace menus lack arrow-key handling and Esc; loading skeleton and Start/Stop pending spinner (direction section 8).

## 3. Tracker

Order, top to bottom: `PageHeader` "Time tracker", timer bar, list.

### 3.1 Timer bar (`section[aria-label=Timer]`, `data-testid=timer-bar`)

One card (`rounded-lg border bg-card shadow-xs`), `@container`, contents wrap.

| Container width | Timer mode layout | Manual mode layout |
|---|---|---|
| >= 1100px | one 64px row: Description (flex-1) · project and tags · billable · divider · elapsed · Start/Stop (96px) · mode switch | one 64px row: Description (min 160px here) · project and tags · billable · divider · start–end · date · duration · Add (96px) · mode switch |
| 880 to 1099px | same single row as above | wraps: Description full width; the other controls under it, Add (flex-1) before the mode switch |
| < 880px | wraps: Description full width; row 2 project and tags, billable, elapsed, Start/Stop (flex-1), mode switch, on as many lines as they need | same wrap as above |

In a single row only the project button gives way (name and client truncate); the fields of a fixed width keep it.

- Description: `h-10`, `min-w-60`, placeholder "What are you working on?" (timer) or "What did you work on?" (manual).
- Elapsed: `text-xl font-semibold tabular-nums`. Idle it is `muted-foreground` and not interactive. Running it is a 40px button (opens the start-time editor), `accent` fill on hover and while open.
- Start is `Button size=lg` in the primary style. Running: "Stop" with a static 8px dot (`bg-primary-foreground`), same width, no layout change. No pulsing.
- Mode switch: segmented control, two 32px icon buttons (`size=icon`), `aria-pressed`, `aria-label` "Timer mode" / "Manual mode". Sits after Start/Add, on the same line where there is room.
- Billable: 40px ghost icon button, `aria-pressed`; on state is an `accent` fill with the icon in `accent-foreground`.
- Manual mode with a running timer shows a strip under the bar (`mt-2`, bordered card like the bar): muted "Timer running" on the left, then the elapsed time (`text-xl font-semibold tabular-nums`, not interactive) and the same 96px "Stop" button as timer mode on the right. Stop works from here without a mode switch; the mode stays manual.

### 3.2 Start-time editor

A popover form anchored to the bar (not to the elapsed button): `absolute top-full right-0 mt-2`, `w-[min(18rem,100%)]`, `bg-popover`, `shadow-md`, `z-40`. Label "Start time", a `datetime-local` input with seconds, error text under it (`text-xs text-destructive`, `role=alert`), Cancel (ghost) and Save. Esc closes, autofocus on the input. Must lie fully inside the viewport at 375 and 320.

### 3.3 Toast

Fixed `bottom-4 right-4`, `max-w-sm`, `bg-popover`, `shadow-md`, 5s. Icon (`success` check or `destructive` alert) plus one sentence. `role=alert` for errors, `status` for confirmations ("Saved 0:45:00.", "Added 0:45:00 to yesterday." (the day of the entry: today, yesterday, a weekday within the last week, else "Tue, Nov 24"; CLK-108), "Under a second: nothing was saved."). The message that a timer still runs in another workspace (CLK-378) has no time limit: it has a Dismiss button, and goes by itself once the timer has ended or the page shows its workspace. A shorter toast takes its place for 5s.

### 3.4 List

- Week heading row: `h2` "This week" (16px/600) left, "Week total 5:00:04" right (value 14px/600 `tabular-nums`). No horizontal inset: it aligns with the card edges.
- Day card: `rounded-lg border bg-card shadow-xs`, header 40px on `muted/50` with the day label and "Total" value, rows in a `divide-y` `ul` that is its own `@container`.
- Entry row, 44px minimum:
  - `@[560px]` and up: grid `description (1fr) · $ toggle (2rem) · time range (11rem, right) · duration (5.5rem, right, 600) · actions (4rem)`. Actions are two 32px ghost icon buttons: Continue (play) and `⋮` (Duplicate, Delete).
  - Below 560px: description on its own line (truncate) with the actions at its right, then the `$` toggle, range and duration on a second line.
  - Every part of the row is editable in place (CLK-9): the description and the duration turn into an input on click (Enter or leaving saves, Esc cancels; a refused value stays open with an inline `role=alert` message); the time range opens a 18rem popover with Date, Start time and End time (an End the user types is read on the start's day, so one not after the start is refused with a pointer to the duration field, never read as the next day; an End left alone keeps the entry's saved `+N` days); the `$` toggle is `aria-pressed` (accent fill when on). A change shows at once and a refusal puts it back with an error toast.
  - Delete removes the row at once and raises a toast "Entry deleted." with Undo for 6 seconds (`aria-live=polite`, bottom right like the timer toast).
  - Project and tag columns are not shown until CLK-14. When it lands, the project goes between description and marker at `@[720px]` and above, and below it as a line under the description. Do not reserve an empty column in the meantime.
- Hover: `accent/50` fill. Durations are always `h:mm:ss` with `tabular-nums`.
- "Load more" is an outline button, centered; the end of the list reads "No older entries."

## 4. States

| State | Look | Copy |
|---|---|---|
| Empty list | `EmptyState bordered`: title (16px/500, foreground), one muted sentence, no action because Start sits directly above (recorded exception to direction section 8) | "No time tracked yet" / "Start the timer above, or switch to manual mode to add a past entry." |
| Empty list, timer running (CLK-187) | Same `EmptyState bordered`, so the card does not jump on Start or Stop | "Your timer is running" / "The entry appears here when you stop it." |
| Running | Stop button, static dot, live elapsed time; tab title `▶ 0:00:07 · description` | none |
| Pending start/stop | Not yet designed: spinner in the button, same width, `aria-busy` on the section (the section already sets `aria-busy`). Ticket to follow. | none |
| Loading route | Not yet built: skeleton of the final heights (bar 64px, week heading, day cards). Blocked on the spec's frozen clock (`timer.spec.ts` stale tab). Ticket to follow. | none |
| Error | Toast for server and network errors; field error inside the start-time editor; manual form errors arrive as toasts | "Couldn't reach the server. Try again." |
| Long-running timer (CLK-404) | A bordered card like the bar, under it so the bar never moves: `warning` clock icon, two lines, a 32px "Dismiss" button. Shown from 10 hours; dismissed per entry, kept in the browser | "Your timer has been running for more than 10 hours." / "Running 11 h 5 min, since 1:54 AM today. Stop it, or edit its start time." |
| Disabled | Start/Stop disabled while a request is in flight or the timer has no server id yet; 50% opacity, no pointer events | none |
| Focus | Solid 2px `--ring`, 2px offset, on every control. Menu items use an inset ring (`data-highlighted:ring-2 ring-inset`), enforced by `components/focus-ring.test.ts` | none |
| Placeholder pages | None left: Calendar is built (`calendar.md`) and Reports has its own screens. A section that is not built yet gets `PageHeader` plus `EmptyState bordered` | "<Section> is on the way" |

## 5. Acceptance criteria (copy into the ticket of any screen group that adds a bar, table or filter row)

- [ ] At 1440, 1024, 768 and 375, light and dark: no horizontal page scroll, nothing clipped.
- [ ] Every multi-column layout switches on `lg:` or an `@container`; no `sm:` or `md:` on a layout that sits inside the page frame.
- [ ] Free-text inputs are at least 240px wide or on their own full-width row.
- [ ] Popovers are fully inside the viewport at 375 and 320.
- [ ] Controls named in `direction.md` section 4 use the specified sizes (icon buttons 32px, primary actions 40px).
- [ ] Every state in section 4 exists for the screen: empty, loading, error, disabled, focus.
- [ ] After screenshots at the four widths are in `docs/pr-shots/<ticket>/`, named `<state>-<theme>-<width>.png`.

## 6. Alternatives rejected

- **`sm:` breakpoints for the bar**: simplest, but it measures the window, not the column, and broke at 768. Rejected for container queries.
- **Hiding the sidebar until `lg`**: gives the content 768px at tablet width, but costs the one-click navigation that Brightline and Kestrel use all day. Kept at `md`.
- **Reserving the project column now**: keeps the grid stable for CLK-14 but leaves a dead 1fr gap beside every description. Dropped until the data exists.
- **A floating action button for Start on mobile**: hides the elapsed time and conflicts with the toast. Kept Start in the bar.

## 7. Entry row at desktop width: the project stays readable (CLK-205, audit 2026-12-10)

**Problem** (`docs/screenshots/audit-2026-12-10/tracker-light-desktop.png`): at 1440 the list is about 1100px wide, but the project slot is fixed at 15rem (`@[900px]:w-60`) and the trigger is capped at `max-w-56`. "Menu and signage · Harbor Coffee" renders as "Menu and sign… · Harbor Cof…" while a short description like "Team sync" leaves 250px of empty space beside it. Name and client shrink at the same rate, so the project name, the part that matters, is the one that gets cut.

**Rules** (`entry-row.tsx`, the `row` variant of `project-picker.tsx` and `ProjectLabel`; the `bar` variant and the timer bar don't change):
1. **Columns stay aligned.** Project and tag slots keep a fixed width per container size, so the eye scans down one column (direction §1.3). Rejected below: content-width slots.
2. **Widths by list container** (the `ul` is already the `@container`):

   | container | description | project slot | tag slot |
   |---|---|---|---|
   | `< 900px` | as today (wrapping line; CLK-160 owns 375 and 320) | as today | as today |
   | `@[900px]` to `@[1080px]` | `flex-1`, at least 8rem (as today) | 15rem (as today) | 13rem (as today) |
   | `@[1080px]` and up | `flex-1`, at least 12rem | **18rem** | 13rem |

   Why 1080: the first grid column is the container minus 32px padding, the 1.5+11+5.5rem columns and three 16px gaps (368px in all). 12rem + 18rem + 13rem + the 12px and 4px gaps need 704px, so `@[1080px]` is the smallest container where the pickers don't wrap. The list is about 1104px at a 1440 window (max-w-6xl less padding) and about 1010px at 1280.

   The `max-w-56` cap on the row trigger goes; the trigger fills its slot (`max-w-full`).
3. **The client gives way first.** Inside `ProjectLabel` (row variant), the project name is `shrink-0 max-w-full truncate` and the client is `min-w-0 truncate`. The client shrinks to "· Harb…" and then to "·…" before the name loses a character. Only a name longer than the whole slot truncates. The trigger's `aria-label` and a `title` keep the full "Project, Client" text for both.
4. Dot, gaps, font weights and colors don't change. Name stays 14/500 foreground, client 14/400 `muted-foreground`.
5. No new breakpoints on the viewport (`sm:`/`md:`/`lg:`); container queries only (section 1).

**States:** no project: the `FolderPlus` affordance as today, left-aligned in the slot. Archived project: same label. Long description and long project: the description truncates first down to its 12rem minimum, then the client, then the name.

**Acceptance criteria (CLK-205)**
- [ ] At 1440x800 (list container ≥ 1080px), light and dark, with the Brightline-style seed: "Menu and signage · Harbor Coffee", "Website redesign · Linden Hotel Group" and "Trade show kit · Verde Outdoor" show the **project name in full** in every row. The client may truncate.
- [ ] At 1280x800 (list container 900–1080px), every project name of 16 characters or fewer shows in full. Only the client truncates, and the pickers stay on the description's line.
- [ ] Project and tag columns start at the same x in every row of a day card (screenshot check; ±1px).
- [ ] The description is never narrower than 12rem at a list container of 1080px or more, and the pickers never wrap under it there.
- [ ] Hovering or focusing a truncated label shows the full "Project · Client" (`title`), and the accessible name is unchanged ("Project: X, Client. Change").
- [ ] 375, 768 and 1024 (list container below 900px) render as today (visual baseline diff limited to the desktop shots, or CLK-160's when both land).
- [ ] Visual baselines updated (`pnpm test:visual:update`), with after shots at 1440 and 1280, light and dark, in `docs/pr-shots/CLK-205/`.

**Alternatives rejected**
- *Content-width project slot (`w-auto`)*: it would never truncate, but the project column would start at a different x in every row and the list would stop scanning as a table. Rejected.
- *Client on a second line under the project*: it shows everything, but rows grow past 44px and the day cards double in height. Rejected; the client is secondary and stays in the `title`.
- *Hiding the client at desktop*: wastes the space we just made. Rejected.
