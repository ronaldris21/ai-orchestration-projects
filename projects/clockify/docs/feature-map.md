# Hourglass feature map

Reference product: Clockify (clockify.me). We copy behavior, information architecture and layout patterns. Name, logo, copy, colors and illustrations are ours.

**Sources** (surveyed 2026-12-05 by the PM): Clockify's public features page and help-center articles (time entries, timesheet, summary, detailed and weekly reports, workspace settings), plus screens captured from the user's own logged-in Clockify workspace. The captures are in [`reference/`](reference/README.md), with the logo hidden and personal data masked. They are internal references and never ship in the app.

**Priority:** `P0` = needed for a credible demo of the core loop. `P1` = a Clockify user expects it. `P2` = nice to have.
**Milestone:** M0 scaffold · M1 core loop · M2 breadth · M3 polish and Level-3 bets. The milestones are defined in [`roadmap.md`](roadmap.md).

## Screen layouts (reference descriptions)

- **App shell**: a left sidebar with the nav items (Time tracker, Calendar, Reports, Projects, Clients, Tags, Team, Settings), a top bar with the workspace switcher and the profile menu. The content area sits on a light gray background, and each page is a white card. The sidebar collapses to icons on narrow screens.
- **Time tracker**: a full-width timer bar is pinned at the top of the page. From left to right it holds a description input ("what are you working on?"), a project picker, a tag icon, a `$` billable toggle, the elapsed time (`00:00:00`) and a Start/Stop button. Two small icons on the far right switch between timer mode and manual mode. Below the bar is a list grouped by week (header "This week", with the week total on the right). Inside each week, entries are grouped by day (header "Today" or "Fri, Dec 5", with the day total on the right). Each row shows the description, the project (as a colored dot plus name, then the client), tags, `$`, the `start – end` range, the duration, a play (continue) button and a `⋮` menu (duplicate, delete).
- **Calendar**: a week grid with days as columns and hours as rows. Entries are blocks colored by project, labeled with the description and the duration. Day totals sit in the column headers. Click or drag an empty slot to add an entry. Drag a block to move it and drag its edge to resize it.
- **Reports**: tabs for Summary, Detailed and Weekly. Under the tabs are a filter bar (team, client, project, tag, billable, description) and a date range picker with presets.
  - Summary: a bar chart of time per day, then a "group by / sub-group by" selector, then a breakdown table next to a donut chart.
  - Detailed: a table of every entry, editable inline.
  - Weekly: a grid of rows (project or user) by day, with totals.
  - Every report has an export menu.
- **Projects**: a table (name with color dot, client, tracked time, amount, access) with an "Active/Archived" filter, a search box and a "Create project" button. Clicking a project opens its settings (name, client, color, billable by default, hourly rate).
- **Clients / Tags**: simple lists with an add-inline input, a search box, an active/archived filter, and edit and archive actions on each row.
- **Team**: a members table (name, email, role, billable rate) with an invite button. Built in CLK-3; rates are added in M2.
- **Timesheet**: a week grid with one row per project and one column per day, where you type hours into the cells. Rows and columns have totals. You can add a row and move between weeks. Admins can switch to a teammate's timesheet.

## Feature table

| # | Area | Screen | Feature | User action | Pri | Milestone | Ticket |
|---|---|---|---|---|---|---|---|
| 1 | Platform | Shell | Sidebar nav, top bar, responsive layout | navigate between areas | P0 | M0 | CLK-1 |
| 2 | Platform | — | Health endpoint, 3 environments, pipeline | — | P0 | M0 | CLK-1, CLK-2 |
| 3 | Auth | Sign up / log in | Email + password, a workspace on sign-up, roles owner/admin/member | sign up, log in, log out | P0 | M0 | CLK-3 |
| 4 | Team | Team | Invite by link, change role, remove member | manage members | P0 | M0 | CLK-3 |
| 5 | Tracker | Timer bar | Start/stop timer with description; one running timer per user; starting a new one stops the old one | click Start / press Enter | P0 | M1 | CLK-4, CLK-7 |
| 6 | Tracker | Timer bar | Running timer survives reload, a second tab and a closed tab; the tab title shows the elapsed time | reload, open a 2nd tab | P0 | M1 | CLK-7 |
| 7 | Tracker | Timer bar | Edit the running timer's start time | click elapsed time | P1 | M1 | CLK-7 |
| 8 | Tracker | Timer bar | Billable toggle | click `$` | P1 | M1 | CLK-7, CLK-9 |
| 9 | Tracker | Timer bar | Manual mode: add an entry with date, start/end or duration | toggle mode, Add | P0 | M1 | CLK-10 |
| 10 | Tracker | Entry list | Entries grouped by week and by day, with week and day totals; load older weeks | scroll, load more | P0 | M1 | CLK-8 |
| 11 | Tracker | Entry list | Inline edit of description, start/end, date and duration | click a field, type | P0 | M1 | CLK-9 |
| 12 | Tracker | Entry list | Continue (start a new timer with the same details), duplicate, delete with undo | play, ⋮ menu | P0 | M1 | CLK-9 |
| 13 | Tracker | Timer bar + list | Project picker: search, grouped by client | pick project | P0 | M1 | CLK-13, CLK-14 |
| 14 | Tracker | Timer bar + list | Tag multi-select | pick tags | P0 | M1 | CLK-13, CLK-14 |
| 15 | Tracker | Entry list | Empty state with a first-step hint | — | P1 | M1 | CLK-8 |
| 16 | Projects | Projects | Create/edit project: name, client, color, billable by default | create, edit | P0 | M1 | CLK-5, CLK-11 |
| 17 | Projects | Projects | Archive/restore, active/archived filter, search | archive, filter | P0 | M1 | CLK-11 |
| 18 | Clients | Clients | Create, rename, archive, search clients | manage clients | P0 | M1 | CLK-5 |
| 19 | Tags | Tags | Create, rename, archive, search tags | manage tags | P0 | M1 | CLK-12 |
| 20 | Reports | Summary | Date range with presets; group by project, client or user plus a sub-group; totals that add up to the second | pick range, group by | P0 | M1 | CLK-15 |
| 21 | Reports | Summary | Bar chart per day, donut breakdown, group by tag | view charts | P1 | M1 | CLK-16 |
| 22 | Reports | All | Members see only their own time; owners and admins see everyone's | — | P0 | M1 | CLK-15 |
| 23 | Profile | Profile | Time zone (CLK-3); week start, date format, 12/24h clock, duration format | edit profile | P1 | M1 | CLK-19 |
| 24 | Data | — | Dev mock data (`pnpm db:seed`) | — | P0 | M1 | CLK-17 |
| 25 | Data | — | Production customer seed and persona logins (`pnpm db:seed:customers`) | — | P0 | M1 | CLK-18 |
| 26 | Reports | All | Filter bar (team, project, client, tag, billable, description), state kept in the URL | filter, share link | P1 | M2 | CLK-20 |
| 27 | Reports | Detailed | Paginated entry table with totals; inline edit within permissions | review, fix entries | P1 | M2 | CLK-21 |
| 28 | Reports | Weekly | Project or user × day grid with row and column totals | pick week | P1 | M2 | CLK-22 |
| 29 | Reports | All | CSV export of summary, detailed and weekly with the current filters | export | P1 | M2 | CLK-23 |
| 30 | Rates | Settings / Team / Projects | Billable hourly rates for the workspace, members and projects (project > member > workspace); currency | set rates | P1 | M2 | CLK-24 |
| 31 | Rates | Reports | Billable amounts in reports; rates and amounts hidden from members | view amounts | P1 | M2 | CLK-25 |
| 32 | Calendar | Calendar | Week/day view of entries as blocks, with day totals | browse weeks | P1 | M2 | CLK-26 |
| 33 | Calendar | Calendar | Drag to create, move and resize, snapping to 15 minutes | drag | P1 | M2 | CLK-27 |
| 34 | Timesheet | Timesheet | Own week grid: type hours per project per day | type in cells | P1 | M2 | CLK-28 |
| 35 | Timesheet | Timesheet | Team timesheet: owners and admins view and edit a member's week | pick teammate | P1 | M2 | CLK-29 |
| 36 | Projects | Projects | Tracked time and amount columns on the projects list | — | P1 | M2 | CLK-30 |
| 37 | Tracker | Entry list | Bulk select: delete, change project/tags/billable | select rows | P2 | M3 | — |
| 38 | Tracker | — | Keyboard shortcuts (n new, s stop, c continue, m manual) | keys | P2 | M3 | — |
| 39 | Tracker | — | Long-running timer warning (e.g. over 10h) | — | P2 | M3 | — |
| 40 | Projects | Projects | Tasks under projects | add tasks | P2 | M3 | — |
| 41 | Projects | Projects | Estimates and progress bar | set estimate | P2 | M3 | — |
| 42 | Projects | Projects | Public/private projects with member access | set access | P2 | M3 | — |
| 43 | Settings | Workspace | Who can create projects, clients and tags; required fields; time rounding in reports | configure | P2 | M3 | — |
| 44 | Settings | Workspace | Lock entries older than a date | set lock date | P2 | M3 | — |
| 45 | Dashboard | Dashboard | Team and personal charts (top projects, activity) | view | P2 | M3 | — |
| 46 | Reports | All | Shared read-only report links, PDF export | share | P2 | M3 | — |
| 47 | Timesheet | Timesheet | Copy last week, templates, submit for approval | copy, submit | P2 | M3 | — |
| 48 | Audit | Settings | Audit log of entry, project, client and tag changes | view log | P2 | M3 | — |
| 49 | Level 3 | Tracker | AI time categorization: suggest project and tags from the description, accept with one click | accept suggestion | P2 | M3 | bet |
| 50 | Level 3 | Tracker | Natural-language entry ("2h design for Acme yesterday") | type a sentence | P2 | M3 | bet |

**Out of scope** (see `vision.md`): billing, invoices, expenses, time off, scheduling, kiosk, GPS, screenshots and activity monitoring, integrations, SSO and mobile apps.
