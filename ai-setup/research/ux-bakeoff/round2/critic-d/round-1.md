# Critic on D, round 1 (screenshots of a33d360581c3)

**Scores (Projects, Team and Reports together)**

1. **Task success: 4.** All three main tasks are obvious. Phone Weekly is the exception (`weekly-week-mobile-light`).
2. **Hierarchy: 4.** Titles, primary buttons and totals read first. The red Remove links pull the eye on `team-default-desktop-light`.
3. **Grouping: 3.** Phone invite rows break apart (`team-default-mobile-light-full`), and phone detailed entries have loose parts (`detailed-week-mobile-light`).
4. **Consistency: 3.** Native selects sit beside custom dropdowns, and the phone date field looks like a text input (`summary-week-mobile-light`).
5. **Targets and choices: 3.** Remove sits tight against the role control (`team-default-mobile-light`), and the chart's "Table" switch is a bare word (`summary-week-desktop-light`).
6. **Feedback and status: 3 (mostly unverified).** No still shows a toast, saving, copied or busy state. The visible "You", sort arrow and match count are fine.
7. **States: 4.** Empty, no-match, one-row, 45-row and read-only states explain themselves. No loading or error shot was supplied.
8. **Error prevention: 3 (mostly unverified).** No confirmation or validation is shown. Phone Remove and Revoke are icon-only (`team-default-mobile-light`).
9. **Recognition and efficiency: 3.** Sortable headers other than the active one give no cue (`projects-default-desktop-light`), and phone weekly names can't be recognised.
10. **Minimalism and density: 3.** The donut repeats the Summary table, the Billable column repeats one word, and phone detailed entries are tall.
11. **Motion purpose: 3 (not assessable from stills).** This is a placeholder, not a judgement.
12. **Responsive and accessible: 2.** Phone Weekly clips numbers and names. Keyboard and axe results can't be judged from images.

**Findings, worst first**

1. `weekly-week-mobile-light` and `-full`, table (Reports) · Names shrink to "Brand g…" and "Custom…", and the hidden day columns show as stray "0", "2" and "4" slivers that look like values · 12 · **3** · Under 768 px, give the sticky name column about 150 px with two-line names, and fit exactly one or two whole day columns beside the sticky Total, with scroll snap. Cost: one fewer day visible at rest.

2. `team-default-mobile-light-full`, Pending invites (Team) · On two of three rows the revoke trash icon wraps alone to the lower left. It reads as belonging to the next invite, and those rows are taller · 3 · **2** · Fix the icon at the top right on the email line, with Copy link on the metadata line. No added control, and each wrapped row gets shorter.

3. `summary-week-desktop-light`, "Table" at the chart's top right (Reports) · It looks like a column label or stray word, not a button, so people won't find the chart's data view · 5 · **2** · Style it as a bordered toggle with an icon, named for the action ("Show as table"). Cost: a slightly wider control in an already empty header row.

4. `summary-week-mobile-light` and `detailed-week-mobile-light`, date field (Reports) · With no calendar icon or chevron it looks like a filled text input. Desktop and phone Weekly have arrows, a chevron or both, and this one gives no sign that it opens a picker · 4 · **2** · Use the desktop trigger (icon, range, chevron) at 375 px. No height or width cost.

5. `detailed-week-mobile-light`, entry rows (Reports) · Each entry takes about 145 px, so only about three and a half fit on a screen. The ⋮ floats on the project line and the user sits alone on a fourth line · 10 · **2** · Put the user on the date line ("Fri, Nov 27 · Tomás Rivera") and ⋮ beside the duration. Keep tags and billable on the time line. This saves about 20 px per entry and removes no data.

6. `team-default-mobile-light`, member rows (Team) · An icon-only Remove sits a few pixels from the role select on eight rows. The person-minus glyph is small, and a mis-tap hits the destructive action · 8 · **2** · Move Remove into a ⋮ menu like the Projects rows, labelled "Remove from workspace". Cost: one extra tap to remove someone.

7. `team-default-desktop-light`, Remove and Revoke column (Team) · Eleven red text actions are the strongest colour on the page and compete with Invite and the people list · 2 · **1** · Show them in neutral text and turn red on hover, on focus and in the confirmation. No space cost.

8. `team-default-desktop-light`, invite row versus member rows (Team) · The invite's "Member" is a native select and the row role controls are a different custom control, about 130 px apart · 4 · **1** · Use the row role control in the invite form. No space cost.

9. `team-member-mobile-light`, top of page (Team) · There is an empty band of about 50 px above the permission sentence and no page name, so it looks like something failed to load · 10 · **1** · Remove the empty title row, or show "Team" in it. Either way, no data moves down.

10. `projects-default-desktop-light`, table header (Projects) · Only Name shows a sort arrow. Nothing shows that Client and Tracked sort, so "which project has the most time" looks unanswerable · 9 · **2** · Add a faint up/down icon to the inactive sortable headers. No added control or height.

11. `projects-default-mobile-light`, long project name (Projects) · "Customer onboarding redesign for the…" is cut after two lines, and projects that differ only at the end would look identical · 7 · **2** · Let names wrap in full. Cost: about 20–40 px on the rare long row.

12. `projects-nomatch-desktop-light` and `-mobile-light`, empty card (Projects) · "Clear search" looks like plain bold text. The card also says to check the archived list but gives no way there · 7 · **2** · Make "Clear search" a bordered button and make "archived list" an inline link that keeps the query. No extra control row.

13. `projects-default-mobile-light`, sort select and Name header (Projects) · Sorting is offered twice, in "Name A–Z" and in the tappable-looking "Name ↑" header, and it crowds the filter row · 10 · **1** · Keep the select, which can sort by client, and make the phone header a plain label. This removes a duplicate.

14. `projects-default-desktop-light`, Billable column (Projects) · All 12 rows (and all 45 in the large shot) say "Billable" in dark text, so the common value hides any exception · 10 · **1** · Mute or blank the default and mark only "Non-billable". Keep the column and give screen readers the full value.

15. `summary-year-desktop-light-full` legend and `summary-year-mobile-light` chart (Reports) · "Other (5 proje…" is cut off, and on the phone the last bar (Nov, the tallest and latest) has no axis label · 7 · **1** · Let the legend label wrap, and anchor the every-other-month labels on the last month. No space cost.

**Must not change**

- Data starts high on desktop. The table header or first row is inside the y limits on all three reports, and the total shows without scrolling at 375 px.
- Projects' phone rows (name, client and billable, tracked time) and the single role control per member with "You" marked.
- The shared Reports toolbar, the hatched non-billable bars and the numbered donut keyed to its legend.
