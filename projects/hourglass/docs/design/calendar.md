# Screen spec: calendar

Ticket CLK-26 (Jira CLOCK-29), read view only. Drag to create, move and resize is CLK-27. Tokens and states come from `direction.md`; the container-query rule from `tracker.md` section 1.

Route `/calendar?view=week|day&date=YYYY-MM-DD`. The URL is the only state: Previous, Next, Today and the Day/Week switch are links. No `date` means today, so "Today" stays right after midnight. A bad `view` or `date` falls back to this week.

## Layout

| Part | Spec |
|---|---|
| Toolbar | Previous and Next (32px icon links, "Previous week" / "Next day" labels), Today (outline), the range ("Mar 9 – 15, 2026", "Tue, Mar 10, 2026"), and a Day/Week segmented switch on the right. Wraps below 640px |
| Grid card | `rounded-lg border bg-card shadow-xs`, height `clamp(24rem, 100dvh - 14rem, 60rem)`, scrolls inside the card (both axes). Opens scrolled to 07:00 |
| Day header | 56px, sticky. Weekday, date number (primary pill for today), then "Total h:mm:ss". A day with nothing is `0:00:00` in muted text |
| Hour rows | 60px per hour, so one pixel is one minute. Labels "12 AM" to "12 AM" (25) sit just under their line; they are sticky on the left (56px) |
| Week columns | `minmax(6.5rem, 1fr)`: seven columns fit from about 960px of content; below that the card scrolls sideways and the gutter and headers stay put. The page itself never scrolls sideways |
| Day column | `minmax(0, 1fr)` |

## Blocks

- Position: top is the local start in minutes, height the length in minutes, never below 24px. Positions are wall-clock, so on a DST day a block can look an hour off its real length; the label always comes from the stored seconds.
- Color: the project color fill with the ink from `PROJECT_COLOR_INK` (measured for the palette); no project is `bg-muted` with an `input` border. A 1px `card` ring separates neighbours.
- Text by height: 56px and up shows description, project, duration; 40px and up description and "project · duration"; less than that the description only (the rest is in the accessible name and the tooltip).
- Overlap: entries that overlap share the column, split evenly; a group of entries that chain together share one column count. Short entries count as 24px tall for this, so they never hide behind a neighbour.
- Across midnight: one block per day. The part before midnight has a flat bottom and the duration; the part after has a flat top and the word "Continued". The duration is written once.
- Day total: the tracker's own grouping (a whole entry counts on the day it started; a running timer is not counted until it stops), so header and tracker always agree.
- Running timer: drawn from its start up to now, a 4px edge that pulses (not under `prefers-reduced-motion`), and it opens the tracker, where the timer is edited. A red line with a dot marks now in today's column; the clock moves every 30 seconds.
- Click: finished blocks open a dialog "Edit entry" with the tracker's own row (description, project, tags, billable, times, duration), Delete and Done. Saving goes through the row's actions, so the block and the totals update at once and a refused save is taken back with a toast.

## States

| State | Look |
|---|---|
| Empty | The grid stays, with one muted line above it: "No time tracked this week." / "this day." |
| Loading | `loading.tsx`: toolbar and header skeleton in the final heights |
| Error | The app error boundary (a failed query) |
| Focus | 2px ring on every block and link; blocks are buttons in DOM order, day by day |

## Checked

1280 and 375, light and dark: `docs/pr-shots/CLK-26/`. At 375 the day view is the readable one; the week view scrolls inside its card.
