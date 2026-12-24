# Run notes
- d-critic: stopped once after round 0 because it believed the session fork had left a second builder (1 intervention: "you're the only builder, finish"). Its clock includes that pause.
- d-critic: critic round 1 used 129k context tokens in 57 s, 10 findings (2 severity 3, 6 severity 2, 2 severity 1).
- Code reviews (Sonnet, code only, no arm names): control 2 blocking + 5 minor, a 2 + 5, b 1 + 7, c 2 + 6; about 100 s and 170-186k context tokens each. Every arm fails on very short entries beside others.
- CI timing round 2 was stopped at load 41-55 (a full CI was running) and its rows dropped. Rerun when the machine is quiet.
- d-critic: round 1 fixed 10 of 10 (head 893d1f019d65); one builder intervention, plus waits for full CI runs (not counted). Critic round 2 is a fresh agent with round 1's list.
- d-critic: critic round 2 used 137k context tokens in 77 s: 6 new severity 2 findings, 7 of 10 earlier ones fixed, 2 partly, 1 not verifiable. Two of round 1's fixes made something worse (cues leak into other columns, words split mid-word).

## Round 2
- control: started before `arm-common-2.md` existed (a hook refused the file, my mistake). While it was missing, it read the bake-off README, `arm-common.md` and the CLK-242 log, which hold round 1's scores and the flaws the judges named for the calendar. It saw no other arm's work. This may have helped control a little; A and B got the same late message, so ask them what they read. C and D started after the file existed.
- b-impeccable: while looking for the missing instructions it listed the folder and saw file names, including other arms' reports, but opened none.
- Wall times include waits for other sessions' full CI runs (up to about 25 min for c), so they can't be compared between arms.
- a-frontend-design: while the instructions were missing it read `arm-common.md` (round 1 instructions, no results) and saw file names, no results.
- d-critic: critic round 1 (fresh Sonnet, 143k context tokens) gave 15 findings (1 severity 3, 8 severity 2, 6 severity 1); D fixed all 15 and declined none, 1,147 s wall, head d78d9aed373b. Test edits: added steps only.
- Rubric scores are on a 1 to 5 scale.
- d-critic: critic round 2 (fresh Sonnet, 145k context tokens): 0 severity 3, 5 severity 2, 5 severity 1. Two findings pull against round 1 fixes (whole day columns on Weekly, full project names on phones).
- d-critic: round 2 fixes: 9 fixed, 1 declined (select styles), head 907ce47bc02b. Its cost in round2/runs.tsv is on two rows: builder and critics.
- Kits: the phone Filters image of the "today" control is blank, because today has no Filters button on a phone. It affects only that control, not the ranking.
- Judging pilot (one Opus judge, Projects batch 1, 213k cache write): it called the planted defect a tie because the flaw looked like a capture artifact (title clipped by the shift, video frames without the flaw). The planted flaw is now text faded to about 2.5:1 in every image and frame, all kits were rebuilt with new folder numbers, and the pilot's verdicts were thrown away without reading the ones between designs.
- Code review findings were re-rated on one scale by a fresh Opus agent that saw neither designs nor the reviewers' grades: 40 findings, 23 distinct bugs, 4 high, 13 medium, 6 low (round2/rating/).
- State at 18:25Z: 8 of 36 judges done (access lens on Projects and Team), 12 of 12 controls right; verdicts between designs not opened. Left for after the 20:10Z reset: access on Reports, then user and lead (Opus) on all three pages; one agent checks the 23 bugs in all five designs; second critique; decision; scoreboard and PRs. Backup of keys and verdicts: ~/ai-adoption-backups/clk242-round2.

## Round 2 results (2026-12-24 20:30Z)
- Judging done: 36 of 36 judges, 54 of 54 controls right. Pooled won-tied-lost: d 33-1-2, b 16-7-13, control 11-7-18, a 9-4-23, c 9-5-22 (`round2/judging.md`). Critique: `round2/critique.md`. Same 23 bugs in every version: `round2/bugs.md`. Measurements: `round2/metrics.md`.
- Decision by two no-context Opus agents, same verdicts: d trial, a, b, c reject; checks first (`round2/decision-1.md`, `decision-2.md`). Both ask for the same next run: judge d before its critic (a33d360581c3) against after (d78d9aed373b, 907ce47bc02b), and prove the new checks fail on B01, B09, B11 in all five branches.
- Changes to the planned checks: CLK-311 also fails on shortened names that become identical, cut selected values, overlapping labels, chart marks as targets; CLK-312 first in value, covers reset after success, refusals, tab order; CLK-313 more scenes; CLK-314 screenshots go to the critic, fixed bug list; CLK-315 drops frontend-design; new: removed-assertion gate.
- Scoreboard updated to version 1798144110-ae1a, read value "users" (the owner shared it; pass shared_live "users").
- Correction: "only a keeps a small target" was wrong. Phone month bars are under 24 px in every version.
