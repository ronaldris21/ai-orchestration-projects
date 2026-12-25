# CLK-242 frozen brief, round 2: Projects, Team and Reports (identical for every arm)

Frozen 2026-12-24 before any arm starts. It changes only as a new version noted in CLK-242's log. Base: `x/CLK-242-ux-bench` with `dev` at 56b7b33 merged in.

## Scope
Five pages: `/projects`, `/team`, `/reports/summary`, `/reports/detailed`, `/reports/weekly`. Their components, their loading screens, and server code only where an item below needs a query. Your calendar from round 1 stays as it is, apart from the merge.
The five pages must look like one product, and like your own calendar: same toolbar, date field, filter and table patterns. Branding stays Hourglass; the reference app is a behavior reference only. `docs/design/direction.md` holds.

## Every page
1. **Answer first.** The data starts high on the first screen. Controls take as little room as they can while staying labeled and reachable.
2. **375 px.** Nothing sticks out sideways, and the most important number of each row shows without scrolling sideways.
3. **States.** Loading without a jump, empty, nothing matches, error, read-only role, a 100-character name, one row, 45 rows.
4. **Drafts.** Escape or a click outside never throws away typed text without asking. Focus always lands on something visible.
5. **Feedback.** Every change says what happened. A failure keeps the input.
6. Motion 100–300 ms and only where it explains something; respects `prefers-reduced-motion`.

## Projects
7. A **Tracked** column: the total of stopped entries of each project over all time. Owners and admins see the workspace's time; members see only their own. One aggregated query for the whole list, no query per row. A project without time shows it plainly.
8. Sort by name, client and tracked. Filter by status, by client, and by text. Sort and filters live in the URL, and the page says how many projects match.
9. Create, edit, archive and restore stay, with the billable default and the color. Archiving can be undone from its message.

## Team
10. The list of people is the page; inviting is one action next to the title or a compact row, not the biggest thing on screen.
11. Each member shows **one** role control. Today the role appears three times in a row: badge, select and Save. Changing a role can't happen by accident.
12. Initials for each person, "you" marked, and a search field from 10 members up.
13. Pending invites: email, role, when it expires, a **Copy link** button that confirms, and revoke. The link itself is a secret: never in a tooltip, a log or an analytics call.
14. Admins and members see why they can't do something. Permissions don't change.

## Reports
15. At 1440x900 with the default report: the Summary table's header starts above y = 520 (752 today), the first Detailed row above y = 420, the first Weekly row above y = 360. At 375x812 the total shows without scrolling on all three.
16. **One date control**, the same component as your calendar's picker: presets plus a free range on Summary and Detailed, a whole week on Weekly. It replaces "Date range", "From" and "To". The report's URL format doesn't change, and an old link still works.
17. "Group by" and "Then by" sit with the table they change. The totals sit with the chart or the table, not in a card of their own.
18. Filters: under 768 px they fold into one "Filters (n)" button. Active filters are visible, and each can be removed, or all at once.
19. Chart: readable for 7 days, 31 days and 12 months. The share chart separates its groups by more than shades of gray, and works without color. More than 8 groups fold the rest into "Other".
20. Detailed: at 375 px each entry shows description, project and duration without scrolling sideways. Editing in place keeps working.
21. Weekly: the first column and the total stay visible while the days scroll at 375 px.
22. While new numbers load, the old ones look out of date and are marked `aria-busy`.

## Contract
- The existing browser specs of these pages are the contract: names, labels and test IDs in `tests/e2e/{projects,team,reports*,clients,tags}.spec.ts`. A **step** changes only where an item above changes the interaction, such as filling "From" and "To" (16) or pressing "Save" for a role (11). Every **assertion** about data, permissions and totals stays. List each changed step in the PR with the item's number.
- These marks, for the captures: `data-ux="page-toolbar"` on the block of controls above the data, `data-ux="data"` on the main table or list, `data-ux="date-trigger"` on the date field, `data-ux="filters-trigger"` on the phone's Filters button, `data-ux="total"` on the report's total.
- Rows carry their database ID: `data-item-id` on each project, member, invite and detailed entry row.
- `src/components/catalog` is shared with Clients and Tags. Those two pages must keep working and looking right.

## Out of scope
Money (rates and amounts), team timesheets, saved reports, new export formats, sending email, the app shell, the tracker.
