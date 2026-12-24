# Calendar critique, round 1

## Scores (1–5)
| # | Criterion | Score | Evidence for scores of 3 or less |
|---|---|---|---|
| 1 | Task success | 4 | |
| 2 | Hierarchy | 4 | |
| 3 | Grouping | 4 | |
| 4 | Consistency | 3 | week-desktop: Tue 22 blocks read "2:00", others "2:00:00"; block text is white on blue/pink, black on orange/green; week-mobile: date field has no icon or chevron |
| 5 | Targets and choices | 3 | week-desktop: small, faint "+" in each day header |
| 6 | Feedback and status | 3 | week-desktop: Thu 24 now line; zoom controls show no level; F3 frame 3: Week/Day switch |
| 7 | States | 3 | zoom-min-mobile: "+3" block; week-desktop: Tue 22 cluster. Empty, loading and error states are not in the images, so not assessed |
| 8 | Error prevention and recovery | 4 | |
| 9 | Recognition and efficiency | 3 | week-desktop: "Hom…/Revi…/Pairi…", "↑ 1"; F5 frame 4: focus in picker |
| 10 | Minimalism and density | 4 | |
| 11 | Motion purpose | 3 | F1 frames 3–4, F4 frame 4: fades overlap the grid content. Duration and reduced motion can't be judged from stills |
| 12 | Responsive and accessible | 3 | mobile week and zoom images; F5 frame 4. axe not assessable from images |

## Findings (worst first)
1. **zoom-min-mobile and zoom-max-mobile (light and dark), day strip.** Shows Mon 21 to Wed 23, so today (Thu 24) is off screen. The running entry and now line are gone, and nothing says the strip scrolls sideways. I can't tell from stills whether zooming or reloading caused it. Criterion 12. **Severity 3.** Change: keep today (or the previously visible days) in place on zoom and reload.
2. **zoom-min-mobile, Tue 22, "+3" block.** Three entries become one blank grey box with no names, colours or times. It looks like a no-project entry. Criterion 7. **Severity 3.** Change: keep one real entry lane and put a distinct "+2" chip beside it, or label the box "3 entries · 9:00–11:30" with project colour stripes.
3. **week-desktop, Tue 22 cluster.** At 1440 px all three entries read "Hom…", "Revi…", "Pairi…" with cut-off project names, so they can't be told apart without opening them. Durations also switch to a shorter format here. Criterion 9. **Severity 2.** Change: in narrow lanes, wrap the title over the block's height and drop the project line first; use one duration format.
4. **day (all four), top of the gutter; week-desktop, 8 AM.** The "9 AM" label is sliced in half under the header. In week view the 8 AM label is missing and "Quarterly data pass" is flush against the header, so its start time can't be read. Criterion 3. **Severity 2.** Change: open scrolled about 12 px above the first hour line so its label and the block's top edge show in full.
5. **week-desktop "↑ 1" / "↓ 1"; zoom-max "↓ 11".** The count sits in the gutter and doesn't say which day or time is hidden, so the person has to scroll and hunt. Criterion 9. **Severity 2.** Change: put the cue at the top or bottom of each affected day column, e.g. "↑ 1 · 12:00 AM".
6. **week-desktop and mobile, Thu 24 at about 8:58.** The now line is almost invisible: a small red dot and a sliver, merged with the bottom edge of the running block. The running block also shows no elapsed time at default zoom. Criterion 6. **Severity 2.** Change: draw a 2 px now line above blocks across today's column, and put the elapsed time beside the running title.
7. **F5 frame 4, picker, day 22.** The keyboard focus mark inside the filled week is a faint teal-on-teal box, so a keyboard user can easily lose their place. Criterion 12. **Severity 2.** Change: use a 2 px contrasting inner ring for focus on selected days.
8. **Day headers, "+".** The add control is a tiny grey glyph in a corner, far from the time the person wants. In day view it is alone at the far right of a header about 1100 px wide. In F4 it opens at 09:30 on a future Sunday, followed by a future-entry warning. Criterion 5. **Severity 2.** Change: give it a visible button of at least 32 px next to the day name.
9. **F3 frame 3, Week/Day switch.** Both segments turn pale teal and their labels all but disappear while stepping weeks, which reads as a flash or a disabled control. Criterion 6. **Severity 1.** Change: keep the switch's colours fixed during navigation.
10. **Gutter "− +".** Nothing shows the current slot size; the only cue is a greyed button at either limit. Criterion 6. **Severity 1.** Change: show "60 min" (or a tooltip and brief badge) on change.

## Works, keep as is
- One-row desktop toolbar with preset name, plus day totals and week total in clear positions.
- Picker: presets, two months, whole-week highlight; focus returns to the date field after closing (F5 frames 5–6).
- Blocks sit on their exact times, back-to-back entries share a column, and today's tint and date pill are clear in both themes.
