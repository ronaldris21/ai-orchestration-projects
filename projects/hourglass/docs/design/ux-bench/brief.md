# CLK-242 frozen brief: calendar redesign (identical for every arm)

Frozen 2026-12-24 before any arm runs. Change only by a new version noted in CLK-242's Log.

## Scope: the calendar page only (`src/app/(app)/calendar`, `src/components/calendar`)
Implement all of the following. Branding stays Hourglass: the reference app is a behavior and layout reference, never a visual one.

1. **Proportional time** (CLK-236): block top and height are exact to the minute (±2 px at every zoom). The minimum drawn height is 24 px, and the label shrinks rather than the block lying. Overlap lanes apply **only** to entries whose intervals truly intersect; back-to-back entries share a column. Lanes are computed per collision cluster and kept readable (min lane width 48 px; beyond that, a "+N" chip opens a list).
2. **Zoom** (CLK-236): − / + steps the slot size through 5, 10, 15, 30, 60 (default) and 120 minutes. Hour lines are solid, sub-hour lines dashed. The choice persists in the URL or local storage.
3. **Toolbar and date picker** (CLK-238): one row: Week/Day switch; settings; date field; ‹ ›. The picker has presets (Today, Yesterday, This week, Last week) and two months side by side. In Week view a click selects the whole week. The field shows the preset name or the formatted range. Keyboard-complete, with dialog semantics.
4. **Use the window** (audit #2, #10): the grid fills the space under the toolbar, with no fixed max height and a single scroll container (the page itself doesn't scroll). Sticky day headers with day totals, and a week total in the toolbar. No layout jump when data loads; the empty state is an overlay.
5. **Open where it matters** (audit #3): scroll to the earlier of "now minus 1 h" and the first entry of the visible range, with a "now" line and an off-screen cue for entries above or below.
6. **375 px** (audit #5): Week view becomes a horizontally scrollable 7-day strip that snaps to days (or a 3-day window), with today visible on open. Blocks stay ≥ 24 px tall and readable.
7. **States**: loading (skeleton without jump), empty, error, one running entry, dense day (12+ entries), overlap cluster of 4.
8. **Motion**: purposeful only, 100–300 ms, honoring `prefers-reduced-motion`. No pulsing.
9. **Selector contract** in CLK-242 (accessible names plus `data-ux` hooks); `pnpm ux-bench` must run green on the branch.

## Out of scope
Drag to create or move (CLK-27), Teammates dropdown, reports, tracker, shell timer (separate tickets from the audit).

## Budget (same for every arm)
One builder session on sonnet, at most about 3 h wall time. At most 2 critique rounds where the arm has a loop. Log tokens if visible, wall time, interventions and new dependencies in the PR body.
