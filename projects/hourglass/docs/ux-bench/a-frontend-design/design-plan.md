# Design plan, arm A (`frontend-design` skill)

Skill: `anthropics/claude-plugins-official@c9308d8`, `frontend-design/SKILL.md`, read as a file (not installed). Process: plan, review against the brief, build, critique on screenshots.

## Subject, audience, job
A time tracker's week, seen by a freelancer or small team member who bills by the hour. The job of this screen: answer "where did my week go, and what is missing or wrong?" and fix it. The most characteristic thing in this world is not a headline, it is the total of tracked hours and the shape of the week.

## Pass 1

**Color** (existing tokens only; the skill's "4 to 6 named values" are roles, no new values):
| name | token | light | role |
|---|---|---|---|
| Sheet | `card` | `#ffffff` | the grid, where time lives |
| Desk | `background` | `#f8fbfb` | page |
| Ink | `foreground` | `#101a1b` | totals, titles |
| Pencil | `muted-foreground` | `#546465` | hour labels, meta |
| Glass teal | `primary` | `#007576` | now, today, selection |
| Project paint | the 12 project colors | user data | entry blocks, day tally |

**Type:** the system stack (direction section 3). Roles: page title 24/600, week total 20/600 tabular, day total 14/600 tabular, block and body 12 to 14, hour labels 12. All durations and times tabular.

**Layout:** title and total on the left, controls on the right in the brief's order; the grid takes every remaining pixel.

```
+--------------------------------------------------------------------------------------+
| Calendar  Week total 17:26:00          [Week|Day] [gear] [ This week  v] [<] [>]     |
+------+----------+----------+----------+----------+----------+----------+-------------+
| - +  | Mon 21   | Tue 22   | Wed 23   |[Thu 24]  | Fri 25   | Sat 26   | Sun 27      |
| 1 h  | 4:15:00  | 4:40:00  | 5:00:00  | 3:15:00  | 2:30:00  | 0:00:00  | 0:00:00     |
|      | ===---   | ====--   | =====-   | ===      | ==       |          |             |
+------+----------+----------+----------+----------+----------+----------+-------------+
| 9 AM |[ block ] |[a][b][c] |[        ]|          |          |          |             |
|10 AM |          |          |[        ]|[ block ] |[ block ] |          |             |
|2:34 PM ------------------------------o==========o (teal now line, time in the gutter) |
+------+----------+----------+----------+----------+----------+----------+-------------+
```
Alignment: left for every label and name, tabular right alignment only in lists (the "+N" list).
At 375: two toolbar lines (title + total, then controls); the grid is a 7-day strip showing 3 days, snapping per day, today in view.

**Blocks (pass 1 idea):** pale tint of the project color with a 4px solid spine on the left.

**Signature:** the day tally. Under each day total, one 4px bar, split by project color, its length on one scale for the whole week (8 h, or the busiest day if longer). The week's shape and mix are readable from the header row, without scrolling.

**Also pass 1:** shade all time after "now" (the unspent part of the week), teal now line with a time pill.

**Principles:** hours are the headline; color only ever means a project, or (teal) now and selection; controls sit on the thing they control (zoom sits on the time axis); nothing moves unless the user moved it.

## Pass 2: review against the brief, and what changed
1. **Tinted blocks with a left spine: dropped.** It is the block every calendar product and every generated calendar uses. Project color is this product's data; the tracker, reports and the current calendar paint it solid with a measured ink (`PROJECT_COLOR_INK`). Kept solid fills; the craft goes into the text hierarchy inside them instead (name, project, then time and duration, and one line with the duration at the right when short).
2. **Shading unspent time: cut** (the accessory to remove). A grey future reads as "disabled", and the user may add entries there. The teal now line and pill already say where "now" is.
3. **Day tally: kept, made honest.** A bar that always fills the column would only show mix. One shared scale makes days comparable; it is decorative to assistive tech because the total and the blocks already say the same thing.
4. **"Total" label in each day header: dropped.** Seven repeats of one word; the number sits where totals sit, with a screen-reader "Total".
5. **Middle dots and ALL CAPS:** the current two-line block joins "project · duration" with a dot (a tell the skill names). Replaced by layout: project left, duration right.
6. **A separate Today button: not added.** The brief fixes the toolbar row; Today is a picker preset.
7. **Settings:** only what the brief asks for has a setting: the time scale (jump to any of the six slot sizes).

## Where the skill and the product direction disagree (direction wins)
- "Choose typefaces deliberately, not the default families": direction section 3 requires the system stack (no web font, no layout shift).
- A new named palette: direction section 2 fixes the tokens; no new color values.
- "Open with a hero" and "take aesthetic risk": this is a tool screen in an existing shell, not a landing page. Boldness is spent on one element inside the calendar (the day tally).
- "One orchestrated page-load moment": direction section 6 and brief item 8 allow only motion that explains a change.
