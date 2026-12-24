# Screen spec: calendar

Ticket CLK-26 (Jira CLOCK-29), read view only. Drag to create, move and resize is CLK-27. Tokens and states come from `direction.md`; the container-query rule from `tracker.md` section 1.

Route `/calendar?view=week|day&date=YYYY-MM-DD`. The URL is the only state: Previous, Next, Today and the Day/Week switch are links. No `date` means today, so "Today" stays right after midnight. A bad `view` or `date` falls back to this week.

## Layout

| Part | Spec |
|---|---|
| Toolbar | Previous and Next (32px icon links, "Previous week" / "Next day" labels), Today (outline: the border must render as `border-input`, 3:1 against the surface; links that use `buttonVariants()` without `cn()` lose it to the base `border-transparent`, so wrap the call in `cn()`), the range ("Mar 9 – 15, 2026", "Tue, Mar 10, 2026"), and a Day/Week segmented switch on the right. Wraps below 640px |
| Grid card | `rounded-lg border bg-card shadow-xs`, height `clamp(24rem, 100dvh - 14rem, 60rem)`, scrolls inside the card (both axes). Opens scrolled to 07:00 |
| Day header | 56px, sticky. Weekday, date number (primary pill for today), then "Total h:mm:ss". A day with nothing is `0:00:00` in muted text. In week view the weekday and date are a link to that day's Day view (`?view=day&date=`), the way to read a crowded day and the way to use the calendar at 375 |
| Hour rows | 60px per hour, so one pixel is one minute. Labels "12 AM" to "12 AM" (25) sit just under their line; they are sticky on the left (56px) |
| Week columns | `minmax(6.5rem, 1fr)`: seven columns fit from about 960px of content; below that the card scrolls sideways and the gutter and headers stay put. The page itself never scrolls sideways |
| Day column | `minmax(0, 1fr)` |

## Blocks

- Position: top is the local start in minutes, height the length in minutes, never below 24px. Positions are wall-clock, so on a DST day a block can look an hour off its real length; the label always comes from the stored seconds.
- Color: the project color fill with the ink from `PROJECT_COLOR_INK` (measured for the palette); no project is `bg-muted` with an `input` border. A 1px `card` ring separates neighbours.
- Text by height: 56px and up shows description, project, duration; 40px and up description and "project · duration"; less than that the description only (the rest is in the accessible name and the tooltip). From 56px up the description wraps (`line-clamp` to the lines left after the project and duration lines, `break-words`) instead of one truncated line, so a long block shows its description; below 56px it stays one line.
- Narrow blocks: when a group has 3 or more columns in week view a block is under about 45px wide and shows only the first letters. That is accepted: the full text is in the accessible name and the tooltip, and the day header link opens the Day view. Do not add horizontal scrolling or smaller text to fix it.
- Overlap: entries that overlap share the column, split evenly; a group of entries that chain together share one column count. Short entries count as 24px tall for this, so they never hide behind a neighbour.
- Across midnight: one block per day. The part before midnight has a flat bottom and the duration; the part after has a flat top and the word "Continued". The duration is written once.
- Day total: the tracker's own grouping (a whole entry counts on the day it started; a running timer is not counted until it stops), so header and tracker always agree.
- Running timer: drawn from its start up to now, a 4px edge, inset inside the fill so it shows on every project color, that pulses (not under `prefers-reduced-motion`; this is the one pulse in the product, required by the CLK-26 acceptance criteria and allowed as an exception to `direction.md` section 6, which prefers a static dot: it animates opacity only and is static under reduced motion), a block under 24 minutes (drawn taller than its time) sits above the now line so the line doesn't cross its title, and a click or Enter opens the same dialog as any block (CLK-229). Its label and dialog give the range as "9:00 AM – now", with the start's date when that is not today. A red line with a dot marks now in today's column; the clock moves every 30 seconds.
- Click on the running block: "Edit entry" with description, project, tags, billable and the start time (the timer bar's start editor, in the flow of the dialog, so the overlap question is the same one as CLK-223). No end and no duration. Footer: Delete on the left; "Open in tracker" (ghost link), Done and "Stop timer" (primary) on the right. Stop closes the dialog and the block gets a fixed end; a refused stop keeps the dialog open with a toast.
- Click: finished blocks open a dialog "Edit entry" with the tracker's own row (description, project, tags, billable, times, duration), Delete and Done. Inside the dialog the row hides Continue and the ⋮ menu (Delete is in the footer, and starting a new timer from a dialog that stays open is confusing); the row takes an optional prop for this, the tracker keeps both. Saving goes through the row's actions, so the block and the totals update at once and a refused save is taken back with a toast.

## States

| State | Look |
|---|---|
| Empty | The grid stays, with one muted line above it: "No time tracked this week." / "this day.", followed by a text link "Track time" to `/tracker` (`direction.md` section 8: say the first step). The grid stays because gaps are the point of this screen, which is why this is a line and not the centered block of section 8 |
| Loading | `loading.tsx`: toolbar and header skeleton in the final heights |
| Error | The app error boundary (a failed query) |
| Focus | 2px `--ring` on every block and link; blocks are buttons in DOM order, day by day. Blocks use a 1px offset (`direction.md` says 2px) because a 2px offset would cover the neighbour in an overlapping group; checked visible on slate, blue and amber in both themes |

## Checked

1280 and 375, light and dark: `docs/pr-shots/CLK-26/`. At 375 the day view is the readable one; the week view scrolls inside its card.

## Design review (CLK-26, head e10ee430d9c4)

Checked contrast of every `PROJECT_COLOR_INK` pair: 4.60 to 7.58, all at or above 4.5. Block fills against the card are not required to reach 3:1 because the text names the entry; the weakest are slate on dark (2.39) and indigo on dark (2.88). The red now line is 1.1 to 2.8 against red, pink and purple blocks, which is accepted: the line is also marked by its dot and runs the full column width.
