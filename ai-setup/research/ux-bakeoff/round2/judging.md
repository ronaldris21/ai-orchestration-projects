# Blind judging, round 2: Projects, Team, Reports (2026-12-24)

36 agents: three lenses (person logging time and design lead on Opus 5.6, accessibility on Sonnet 5.6) x 3 pages x 4 batches. All 10 pairs per page in both orders, the flipped order with a different agent. Unnamed left/right sheets of 8 to 10 images per page, on data no builder saw. 234 comparisons, 54 of them controls: **54 of 54 controls right** (identical pair tied, planted low-contrast version lost, new design beat today's page). An earlier pilot judge missed the planted defect because it looked like a capture error; the defect was rebuilt and the pilot's verdicts were thrown away unread, before any real judging.
A pair a lens decided differently in the two orders counts as a tie. Each cell: won-tied-lost out of 12 per page, 36 pooled.

| overall | control | a-frontend-design | b-impeccable | c-library | d-critic | agreement (alpha) | flipped with order |
|---|---|---|---|---|---|---|---|
| projects | 7-2-3 | 3-1-8 | 5-2-5 | 0-1-11 | 12-0-0 | 0.58 | 3/30 |
| team | 4-5-3 | 0-2-10 | 4-3-5 | 6-3-3 | 9-1-2 | 0.02 | 7/30 |
| reports | 0-0-12 | 6-1-5 | 7-2-3 | 3-1-8 | 12-0-0 | 0.77 | 2/30 |
| pooled | 11-7-18 | 9-4-23 | 16-7-13 | 9-5-22 | 33-1-2 | 0.21 | 12/90 |

| pooled, per criterion | control | a-frontend-design | b-impeccable | c-library | d-critic | agreement (alpha) | flipped with order |
|---|---|---|---|---|---|---|---|
| hierarchy | 2-21-13 | 9-19-8 | 6-25-5 | 9-22-5 | 9-23-4 | -0.01 | 29/90 |
| grouping | 8-14-14 | 5-14-17 | 9-16-11 | 16-14-6 | 17-12-7 | 0.01 | 29/90 |
| density | 0-15-21 | 6-17-13 | 13-11-12 | 9-16-11 | 29-7-0 | 0.24 | 22/90 |
| states | 15-10-11 | 10-4-22 | 13-11-12 | 3-5-28 | 32-4-0 | 0.29 | 12/90 |
| readability | 15-9-12 | 12-3-21 | 10-10-16 | 6-10-20 | 27-8-1 | 0.23 | 15/90 |
| overall | 11-7-18 | 9-4-23 | 16-7-13 | 9-5-22 | 33-1-2 | 0.21 | 12/90 |

- projects: a-frontend-design 0.14 (0.04 to 0.34), b-impeccable 0.31 (0.12 to 0.53), c-library 0.04 (0.01 to 0.1), d-critic 0.91 (0.77 to 0.95)
- team: a-frontend-design 0.13 (0.04 to 0.27), b-impeccable 0.43 (0.18 to 0.69), c-library 0.57 (0.29 to 0.83), d-critic 0.72 (0.46 to 0.93)
- reports: a-frontend-design 0.97 (0.91 to 0.99), b-impeccable 0.98 (0.95 to 0.99), c-library 0.9 (0.68 to 0.95), d-critic 1 (1 to 1)
- pooled: a-frontend-design 0.41 (0.22 to 0.61), b-impeccable 0.63 (0.45 to 0.8), c-library 0.42 (0.23 to 0.63), d-critic 0.92 (0.83 to 0.98)

The numbers per design in the list above are the chance of beating the control, with a 95% interval; an interval that includes 0.5 means the judges can't separate it from the control.

## How to read it
- d-critic leads on all three pages and with all three lenses (won-tied-lost: access 10-1-1, lead 11-0-1, user 12-0-0). On Team its lead over the control is not certain (0.46 to 0.93), and the lenses disagree most there (alpha 0.02).
- Sides were balanced: left won 93 times, right 86, one tie.
- The control is second on Projects and last on Reports. b is the steadiest of the others.
- The three pages of one approach come from one build by one agent, so the 36 results are not 36 independent proofs. **It is still one build per approach per round.**
- Round 1 (calendar) went the other way: control 9-2-1, a 6-4-2, b 6-3-3, d 3-2-7, c 0-1-11.
- d's critic works from the same rubric as the final critique (critique.md), and it looked at the same kinds of screens the judges saw, with other data. The other builders could look at those screens too, and were asked to review themselves.
- d's three misses are all on Team: the accessibility judges preferred b to d and were split between the control and d, and the design leads preferred c to d.

## Worst flaw the judges kept naming
- control: month chart labels run into each other and the share legend is cut mid-row; on the phone, controls push the list far down.
- a: phone names and emails cut until people look identical; share bars where 46% looks full; tracked-time bars that say nothing beside one 372-hour project.
- b: patterned share chart that doesn't match its legend; the year is missing on a past range; long names cut on desktop.
- c: phone filters cut to "All clien" and "Name /"; phone chart dates overlap; remove is an unlabeled red icon.
- d: the page title is missing on the phone; the search hint is cut off; the copied message covers the button.
