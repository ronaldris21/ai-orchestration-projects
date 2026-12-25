# Screen spec: calendar

Tickets CLK-26 (Jira CLOCK-29) and CLK-394 (CLOCK-381, design D). A click on empty time adds an entry; dragging to create, move and resize is CLK-27. Tokens and states come from `direction.md`; the container-query rule from `tracker.md` section 1.

Route `/calendar?view=week|day&date=YYYY-MM-DD&zoom=5|10|15|30|60|120`. The URL is the only state. No `date` means today, so "Today" stays right after midnight. A bad `view` or `date` falls back to this week, a bad `zoom` to 60 minutes.

## Layout

| Part | Spec |
|---|---|
| Toolbar | Week/Day switch, settings (the time slot, picked directly), the shared date field ("Mar 9 – 15, 2026"; presets, months and a typed date), Previous and Next, and at the right the total of what is on screen. Below 768px the total goes on its own line |
| Grid card | `rounded-lg border bg-card shadow-xs`. It fills the window under the toolbar and is the page's only scroller. It opens on the first entry, or an hour before now when today is shown and that is earlier; with neither, at 07:00. Zooming keeps the time at its top |
| Day header | 56px, sticky. Weekday, date number (primary pill for today), "Total h:mm:ss" (narrow: only the time, on its own line) and a + button that adds an entry on that day. In Week view the weekday and date link to that day's Day view |
| Hour rows | One slot is 60px, so at the default 60 minutes one pixel is one minute; − and + in the corner step from 5 to 120 minutes. Labels follow the user's time format ("9 AM" or "09:00") and stay at the left (64px). Solid lines on the hour, dashed ones between |
| Week columns | Seven equal columns from 704px of card width. Below that three fill the card and the week scrolls sideways, a day at a time, with the gutter and headers in place. The page itself never scrolls sideways |
| Day column | `minmax(0, 1fr)` |
| Out of sight | "Earlier 9 AM", "Next 1 PM" or "3 more · 9:10 AM" above and below a day whose entries are scrolled away. A click scrolls to the nearest |

## Blocks

- Position: top is the local start in minutes, height the length in minutes, never below 24px. Positions are wall-clock, so on a DST day a block can look an hour off its real length; the label always comes from the stored seconds.
- Color: the project color fill with the ink from `PROJECT_COLOR_INK` (measured for the palette); no project is `bg-muted` with an `input` border. A 1px `card` ring separates neighbours.
- Text by height: 56px and up shows description, project, duration; 40px and up description and "project · duration"; less than that the description only. From 56px up the description wraps between words over the lines left.
- Text by lane width: under 72px the project goes; under 64px the description stays on one line with an ellipsis; under 48px the block shows only that line. What is left out is in the accessible name and the tooltip.
- Overlap, short entries and "+N": see "Lanes and stacks" below.
- Across midnight: one block per day. The part before midnight has a flat bottom and the duration; the part after has a flat top and the word "Continued". The duration is written once.
- Day total: the tracker's own grouping (a whole entry counts on the day it started; a running timer is not counted until it stops), so header and tracker always agree.
- Running timer: drawn from its start up to now, with a dot before the title, the elapsed time where it fits, and a static 4px edge inside the fill (no pulse: CLK-242 brief 8 replaced the one CLK-26 asked for). While it is drawn taller than its time it sits above the now line, so the line doesn't cross its title. A click or Enter opens the same dialog as any block (CLK-229). Its label and dialog give the range as "9:00 AM – now", with the start's date when that is not today. A red line with a dot marks now in today's column; the clock moves every 30 seconds.
- Click on the running block: "Edit entry" with description, project, tags, billable and the start time (the timer bar's start editor, in the flow of the dialog, so the overlap question is the same one as CLK-223). No end and no duration. Footer: Delete on the left; "Open in tracker" (ghost link), Done and "Stop timer" (primary) on the right. Stop closes the dialog and the block gets a fixed end; a refused stop keeps the dialog open with a toast.
- Click: finished blocks open a dialog "Edit entry" with the tracker's own row (description, project, tags, billable, times, duration), Delete and Done. Inside the dialog the row hides Continue and the ⋮ menu (Delete is in the footer, and starting a new timer from a dialog that stays open is confusing); the row takes an optional prop for this, the tracker keeps both. Saving goes through the row's actions, so the block and the totals update at once and a refused save is taken back with a toast.

## Lanes and stacks

`arrange` in `src/lib/calendar/layout.ts`. No entry is hidden, cut or covered without a button that lists it. Positions and heights never change to make room; only the place across does.

1. **Short entries are gathered.** Finished entries under 15 minutes that are too low for a line of text at this zoom (24px), and whose drawn boxes overlap, become one stack: "3 short entries · 0:20:00". A lone one stays a block. An entry of 15 minutes or more is never in such a stack.
2. **Lanes.** Entries that overlap in time get lanes of equal width, and entries that only touch share one. A short entry drawn over the start of the next one shares its lane when the next has a line of room left under it, and its text then starts lower. Without that room the two sit side by side. The lane with the longest entry comes first.
3. **Minimum width.** A lane is at least 28px. A phone's column in Week view (95px) holds three, a 1440px window's five.
4. **"+N".** When the lanes don't fit, 26px at the right are kept for a chip and as many lanes as fit are drawn beside it. An entry goes behind the chip only when none of those lanes is free for all its time. The chip's number is never cut: 10px text from two digits, "99+" from 100.
5. **A running timer always keeps its own block.** It is never gathered with short entries and never behind "+N"; another entry goes there instead. Where only one lane fits (a 320px phone), the timer takes it.

A stack or chip opens a list with each entry's whole name, times, project and duration. A row opens the entry's dialog.

## Adding an entry

A click on empty time, or a day's + button, opens "Add entry" with that day and time, one hour long. The server asks before it saves over another entry. While it saves, the dialog stays open and a refusal shows in it. After 10 seconds without an answer it can be closed, and says that the entry may still be saved; a refusal that comes later is a toast.

## States

| State | Look |
|---|---|
| Empty | The grid stays, because gaps are the point of this screen, with a card over it: "No time tracked this week." / "this day.", the link "Track time" to `/tracker`, and "Or click a time in the grid to add an entry." |
| Loading | `loading.tsx`: a 36px toolbar row and the grid's frame with its day headers. It doesn't pulse |
| Error | The app error boundary (a failed query) |
| Focus | 2px `--ring` on every block and link; blocks are buttons in DOM order, day by day. Blocks use a 1px offset (`direction.md` says 2px) because a 2px offset would cover the neighbour in an overlapping group; checked visible on slate, blue and amber in both themes |

## Checked

`calendar.spec.ts`, and the pictures `calendar-*` and `loading-calendar` in `tests/e2e/visual/`: 1440 and 375, light and dark.

## Design review (CLK-26, head e10ee430d9c4)

Checked contrast of every `PROJECT_COLOR_INK` pair: 4.60 to 7.58, all at or above 4.5. Block fills against the card are not required to reach 3:1 because the text names the entry; the weakest are slate on dark (2.39) and indigo on dark (2.88). The red now line is 1.1 to 2.8 against red, pink and purple blocks, which is accepted: the line is also marked by its dot and runs the full column width.
