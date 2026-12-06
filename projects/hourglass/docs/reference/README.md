# Reference screens (Clockify)

Internal references so QA and builders can compare our screens with the reference product's. Captured by the PM on 2026-12-05 from the user's own Clockify workspace (dark theme, 1504×807 viewport, scaled to 80%).

- **Never ship these in the app** or copy their text, icons or colors. We copy the layout and behavior only. Hourglass has its own brand.
- Before each capture, the logo was hidden and personal names and emails were replaced with "Demo workspace", "Demo Client" and `user@example.test`.
- The workspace holds data from July 2022, which is why some views are empty for the current week.
- PRs for UI tickets put the matching reference image next to a screenshot of our implementation. See TICKETS.md and each ticket's "Reference" section.

| Screen | File | What it shows | Key interactions | Edge states to handle |
|---|---|---|---|---|
| Tracker, list | [tracker-list.png](tracker-list.png) | Timer bar (description, project, tag icon, elapsed, Start, mode icons); the week header with the week total; day cards with day totals; rows with description, project · client, tags, start–end, a date icon, duration, continue and ⋮ | Enter starts the timer; click any field to edit inline; ▶ continues; ⋮ duplicates or deletes | an empty description shows the "Add description" placeholder; an entry crossing midnight; many entries a day |
| Tracker, project picker | [tracker-project-picker.png](tracker-project-picker.png) | A popover with search, projects grouped under a client header (client name and project count), a favorite star and "Create new project" | type to filter by project or client; arrows and Enter; create inline | no projects yet; an archived project is hidden; a long client name |
| Tracker, manual mode | [tracker-manual-mode.png](tracker-manual-mode.png) | The bar switches to start time, end time and a date picker with a computed duration, and the button becomes ADD | edit start or end and the duration updates; pick a date | end before start (the next day); a future date |
| Calendar, week | [calendar-week.png](calendar-week.png) | Week/Day toggle, zoom −/+, day headers with daily totals, hour rows, a "now" line, a Teammates selector and week navigation | click or drag an empty slot to create; drag to move; drag an edge to resize | an empty week (as shown); overlapping entries; a DST day |
| Timesheet, week | [timesheet-week.png](timesheet-week.png) | Project rows with 7 day cells, row and column totals; "Add new row", "Copy last week", "Save as template"; Teammates selector; week picker | type a duration into a cell; Tab moves between cells | a new week with no rows; a cell holding several entries |
| Reports, summary (chart) | [reports-summary-chart.png](reports-summary-chart.png) | Report tabs (Summary, Detailed, Weekly, Shared); the date range; the filter bar (Team, Client, Project, Task, Tag, Description, Apply); Total; per-day stacked bars colored by project; Export, print, share and Rounding | pick a range; filter, then Apply; hover a bar | a range with no data; a long range |
| Reports, summary (table) | [reports-summary-table.png](reports-summary-table.png) | Group by and sub-group selectors; a ranked table (title, duration); a donut with the total in its center | change the grouping; expand a row; sort by duration | "(Without project)" rows; a single group |
| Reports, detailed | [reports-detailed.png](reports-detailed.png) | Total, then one row per entry: description, project · client, tags, user, time range and date, duration, ⋮; a select checkbox; "Add time for others" | edit inline; bulk select; change the user (admin) | pagination for long ranges; a member sees only their own rows |
| Reports, weekly | [reports-weekly.png](reports-weekly.png) | Project rows × Mon–Sun columns with row totals and a bottom totals row; "Group by: Project" | move between weeks; group by project or user | an empty week ("No data to show"); members without time |
| Projects, list | [projects-list.png](projects-list.png) | Filters (Active, Client, Access) and a name search; a table with name (color dot), client, tracked, progress, access, a favorite star and ⋮; "Create new project" | filter or search; sort columns; open the ⋮ menu (edit, archive) | no projects; archived projects |
| Projects, create dialog | [projects-create-dialog.png](projects-create-dialog.png) | A modal with project name, client select, a color swatch, a Public checkbox and a template select; Cancel and Create | create with a client chosen inline | a duplicate name; an empty name |
| Clients | [clients-list.png](clients-list.png) | A "Show active" filter, a search box, an "Add new Client" input with Add; a table with name, address, currency, edit and ⋮ | add inline; rename; archive | a duplicate name; archived clients |
| Tags | [tags-empty.png](tags-empty.png) | The same pattern as Clients, here showing the empty state ("No results") | add inline; search; archive | empty (shown); a duplicate name |
| Team | [team-members.png](team-members.png) | Members, Groups and Reminders tabs; "Add new member"; filters (status, role, group) and search; a table with name, email, role badge, group and ⋮ | invite; change role; remove | the only owner can't be removed; pending invites |
| Workspace settings | [settings-workspace.png](settings-workspace.png) | Left sub-nav (General, Time tracking, Finances, …, Roles & permissions); workspace name; week start; workdays; daily capacity | change the week start and workdays | settings only owners and admins can change |

## Design reference products (CLK-62)

`ref-*.png` are 1440×900 captures of public pages (light theme), taken 2026-12-06 for the redesign research: Toggl Track, Harvest, Linear, shadcn/ui dashboard example, Vercel Geist, Radix Colors and GitHub Primer. What to adopt and avoid from each is in [`../design/research.md`](../design/research.md). Same rule as above: never ship them or copy a brand's name, logo, illustrations, copy or colors.
