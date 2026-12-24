# Calendar critique, round 2

## Scores (1–5)
| # | Criterion | Score | Evidence for scores of 3 or less |
|---|---|---|---|
| 1 | Task success | 4 | |
| 2 | Hierarchy | 4 | |
| 3 | Grouping | 4 | |
| 4 | Consistency | 4 | |
| 5 | Targets and choices | 4 | |
| 6 | Feedback and status | 3 | zoom-min-desktop: now line almost entirely hidden; zoom-max: "3 · 9:10 AM" cues |
| 7 | States | 3 | week-desktop: Tue 22 cluster; day-mobile: cut titles. Empty, loading and error states are not in the images, so not assessed |
| 8 | Error prevention and recovery | 4 | |
| 9 | Recognition and efficiency | 4 | |
| 10 | Minimalism and density | 4 | |
| 11 | Motion purpose | 3 | F1 frames 3–4: the fading picker overlaps the grid and then the new week's data. Duration and reduced motion can't be judged from stills |
| 12 | Responsive and accessible | 3 | zoom-max-mobile: cut-off cue; picker-open-mobile. No 768 px image; axe not assessable |

## Findings (worst first)
1. **zoom-min-desktop and zoom-min-mobile (light and dark), now line at 120 min.** Blocks cover the line; only half a red dot shows at the left edge of Thu 24. The person can't see where "now" is relative to the running entry and the next one. Criterion 6. **Severity 2.** Change: draw the now line above all blocks in today's column.
2. **zoom-max-mobile (light and dark), bottom cues.** A cue for an off-screen day shows as a cut-off "4 · 9 AM" under the time gutter. It reads as broken and belongs to no visible column. Criterion 12. **Severity 2.** Change: clip cues to their own column, behind the gutter, and show them only when that column is visible.
3. **zoom-max-desktop and mobile, bottom cues.** "3 · 9:10 AM" and "4 · 9 AM" don't say what the numbers mean. "↓ 1 PM" sits on top of the Wed "Quarterly data pass" block, which ends at 12, so it reads as that block running to 1 PM. Criterion 6. **Severity 2.** Change: word it "3 more · 9:10 AM" (or "Next 1 PM"), and give the cue an opaque strip or shadow that sets it apart from blocks.
4. **week-desktop (light and dark), Tue 22 cluster.** Titles break mid-word ("Homep / age / build", "check- / out") or cut to "Review threa...", one word per line. It is slow to read. Criterion 7. **Severity 2.** Change: in lanes under about 64 px, never split a word; use one ellipsised title line plus duration.
5. **picker-open-mobile (light and dark).** November comes first, so today and the selected week sit at the very bottom (y≈715 of 812) and would likely fall below the fold on a shorter screen. Stacking also gives two "‹" and two "›" buttons. Criterion 5. **Severity 2.** Change: under 640 px show one month, the selected one, with one pair of arrows (or put it first).
6. **calendar-day-mobile (light and dark), Tue 22.** "Homepage ...", "Review thre..." and "Pairing on c..." are cut to one line although each block has several empty lines below. Criterion 7. **Severity 2.** Change: let the title wrap at word boundaries while the block has height.

## Works, keep as is
- One-row desktop toolbar, per-day and week/day totals, the labelled zoom level.
- Exact time placement, back-to-back entries in one column, today's tint and date pill in both themes.
- Picker presets and whole-week highlight; focus returns to the date field (F5 frames 5–6).

## Previous round's findings
| # | Finding | Status | Image and note |
|---|---|---|---|
| 1 | Today off screen on mobile zoom (sev 3) | Fixed | zoom-min-mobile, zoom-max-mobile: Wed 23–Fri 25, Thu 24 centred |
| 2 | Blank "+3" block (sev 3) | Not verifiable | No r1 mobile zoom image shows Tue 22. zoom-min-desktop and day-mobile show three real lanes, which doesn't prove the narrow 120 min case. Needs a mobile 120 min shot scrolled to Tue |
| 3 | Unreadable Tue cluster | Partly | week-desktop: full "2:00:00" durations, project line dropped, more of each title; words now split mid-word (finding 4) |
| 4 | Sliced hour label and flush block at open | Fixed | calendar-week-desktop (8 AM), calendar-day-desktop (9 AM) show in full |
| 5 | Cues didn't say day or time | Fixed, with a new defect | week-desktop, zoom-max: cues are per column with a time. **Worse:** on mobile a neighbouring column's cue leaks in cut off, and cues now sit over blocks (findings 2, 3) |
| 6 | Faint now line, no elapsed time | Partly | week-desktop: clear line and "0:35:00"; still hidden at 120 min (finding 1) |
| 7 | Weak focus on selected day | Fixed | F5 frame 4: visible light ring on day 22 (small in the frame sheet) |
| 8 | Tiny "+" | Fixed, slightly worse on mobile | week-desktop: bordered button by the day name. calendar-day-mobile and week-mobile: it now touches the total ("4:40:00", "2:30:00"); add a few px of gap (severity 1) |
| 9 | Week/Day switch flash | Fixed | F3 frames 1–6: switch unchanged while stepping weeks |
| 10 | No slot size shown | Fixed | All week and day images: "60 min", "120 min", "5 min" under − + |
