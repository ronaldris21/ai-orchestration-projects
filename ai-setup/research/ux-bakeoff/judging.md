# Blind judging (2026-12-24)

12 agents, three lenses (person logging time, design lead: Opus 5.6; accessibility: Sonnet 5.6), all 10 pairs in both orders per lens, unnamed left/right sheets of 8 images. 78 comparisons, 18 of them controls: **18 of 18 controls right** (identical pair tied, subtle planted defect found, new design beats today's calendar).
A pair a lens decided differently in the two orders counts as a tie. Each cell: won-tied-lost out of 12.

| | control | a-frontend-design | b-impeccable | c-library | d-critic | agreement (Krippendorff alpha) | flipped with order |
|---|---|---|---|---|---|---|---|
| hierarchy | 3-5-4 | 12-0-0 | 7-2-3 | 1-4-7 | 0-3-9 | 0.37 | 7/30 |
| grouping | 5-6-1 | 4-7-1 | 6-6-0 | 0-3-9 | 2-4-6 | 0.17 | 12/30 |
| density | 3-7-2 | 7-5-0 | 3-9-0 | 3-7-2 | 0-0-12 | 0.74 | 8/30 |
| states | 9-3-0 | 0-6-6 | 8-3-1 | 0-6-6 | 0-8-4 | 0.7 | 7/30 |
| readability | 9-2-1 | 8-4-0 | 1-5-6 | 0-4-8 | 2-5-5 | 0.51 | 8/30 |
| overall | 9-2-1 | 6-4-2 | 6-3-3 | 0-1-11 | 3-2-7 | 0.29 | 6/30 |

## Overall ("ship to a paying customer today"), chance of beating the control, with 95% interval
- a-frontend-design: 0.33 (0.07 to 0.65)
- b-impeccable: 0.29 (0.09 to 0.62)
- c-library: 0.03 (0 to 0.09)
- d-critic: 0.11 (0.03 to 0.27)

An interval that includes 0.5 means the judges can't separate it from the control: a and b. c and d are worse than the control. The judges look at the same screenshots, so the intervals say how sure the judges are about these five builds, not how each approach would do on the next build.

## Worst flaw the judges kept naming
- control: overlapping names cut to a few letters, no visible add button, project name missing on mid-length entries.
- a: short entries sliced in half by the next entry.
- b: no duration on short and overlapping entries, even in the wide day view.
- c: the End field runs off the add dialog.
- d: boxed "+" buttons and an extra strip clutter the page, both suggested by its own critic; on the phone a normal entry is hidden behind "+1".

The sliced text (a) and the End field (c) are visible in the builders' own captures. Their self-review didn't report them, and no automatic check looked for them.
