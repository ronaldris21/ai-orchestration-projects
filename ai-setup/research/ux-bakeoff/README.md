# UI bake-off (2026-12-24, CLK-242)

Round 1 redesigned the calendar. [Round 2](#round-2-projects-team-and-reports) redesigned Projects, Team and Reports, and **its verdicts replace round 1's**. The variant PRs are #204 to #207 and #211.

## Round 1: calendar

Question: which design tools or habits should `ai-setup` use when agents build UI? Five builders got the same frozen brief (redesign Hourglass's calendar) on the same model. Only the approach differed.

**Answer: add checks, not design tools.** No approach beat a plain builder with a detailed brief. All five designs hid or covered very short entries, and every automatic check passed them.

| Approach | Blind judging (won-tied-lost of 12) | Chance of beating plain (95% interval) | Output tokens | Must-fix bugs in review | Verdict for `ai-setup` |
|---|---|---|---|---|---|
| control: plain builder | 9-2-1 | | 158k | 2 | stays the default |
| a: Anthropic `frontend-design` skill | 6-4-2 | 0.33 (0.07 to 0.65) | 145k | 2 | trial, marginal |
| b: Impeccable | 6-3-3 | 0.29 (0.09 to 0.62) | 147k | 1 | reject |
| c: shadcn registry and `react-day-picker` | 0-1-11 | 0.03 (0 to 0.09) | 131k | 2 | reject as a default |
| d: plain builder and a screenshot-only critic | 3-2-7 | 0.11 (0.03 to 0.27) | 225k | 4 | reject as built |

What follows from it: CLK-311 to CLK-315. The owner picks the calendar design separately; that pick is taste and doesn't change these verdicts.

### Limits of round 1
- One build per approach, one screen, one builder model. Luck and approach can't be separated.
- Judges are models looking at pictures. Agreement on the overall question was low (alpha 0.29), and 6 of 30 verdicts (10 pairs, 3 judge lenses) flipped when left and right were swapped.
- The Borda cross-check planned in `kpis.md` wasn't run. The ranking rests on Bradley–Terry alone.
- "Blocks at their exact time" started from the drawn blocks, so entries that were never drawn didn't count. Code review found them.
- Everyone had the detailed brief, so its own effect is unknown.

### Round 1 files
- `decision-1.md`, `decision-2.md`: what two agents with no history decided from the evidence, separately.
- `kpis.md`: gates, metrics, weights and thresholds, fixed before judging. `methods-kpis.md`: the research behind them and the 12-point rubric. `tools.md`: the tool survey.
- `metrics.md`, `judging.md`, `ci.md`, `runs.tsv`: the results.
- `critic-prompt.md`, `review-prompt.md`, `judge-prompt.md`, `decide-prompt.md`: the instructions each kind of agent got.
- `score.mjs`: turns verdict files and the key into the ranking. It also lists failed controls, but still writes the ranking, so read that line first. The intervals move by up to 0.03 between runs, because the resampling has no fixed seed.

Round 1's raw evidence (every verdict, review and measurement, the key, the capture script, and the kit script and page as they were then) isn't shipped with the plugin. The kit script and page here are the later round 2 versions. Round 1's are in [commit 6392ffe78371](https://github.com/ronaldris21/ai-orchestration-projects/tree/6392ffe78371/ai-setup/research/ux-bakeoff) on `x/CLK-242-judging`.

## Round 2: Projects, Team and Reports

Same five approaches, each continuing on its own branch. Blind judging, won-tied-lost (12 per page, 36 pooled). All 54 control comparisons were right.

| Page | control | a: frontend-design | b: Impeccable | c: ready-made parts | d: critic |
|---|---|---|---|---|---|
| Projects | 7-2-3 | 3-1-8 | 5-2-5 | 0-1-11 | 12-0-0 |
| Team | 4-5-3 | 0-2-10 | 4-3-5 | 6-3-3 | 9-1-2 |
| Reports | 0-0-12 | 6-1-5 | 7-2-3 | 3-1-8 | 12-0-0 |
| Pooled | 11-7-18 | 9-4-23 | 16-7-13 | 9-5-22 | 33-1-2 |

### Verdicts for `ai-setup`
Two agents with no history decided separately and agreed. Checks come first.

| Approach | Verdict |
|---|---|
| control: plain builder | stays the default |
| a: `frontend-design` | reject |
| b: Impeccable | reject |
| c: ready-made parts | reject as a default |
| d: separate screenshot critic | trial, marginal (about 40% more output tokens) |

All five builds shipped some of the same behavior bugs (`round2/bugs.md`), so add machine checks.

### Limits
- One build per approach per round. The three round 2 pages come from one build, so they aren't three independent results.
- d lost in round 1 and won in round 2. Its critic used the same rubric as the second critique, and it got extra fixing passes.
- The control read round 1's results before building.
- Judges are models looking at still images. Agreement was low pooled (alpha 0.21) and on Team (0.02). On Team, d can't be told apart from the control: its chance of being preferred is 0.72, with an interval from 0.46 to 0.93.
- Bugs come from reading code. None was run.

### Where round 2 is
- `round2/brief.md`, `arm-common-2.md`: what the builders got.
- `round2/judging.md`, `metrics.md`, `bugs.md`, `critique.md`: results. `metrics.json`, `critique.json`, `scores-*.json`, `runs.tsv`: the numbers.
- `round2/decision-1.md`, `decision-2.md`: the two decisions.
- `round2/*-prompt.md`: the instructions for judges, critics, reviewers and deciders.
- `round2/verdicts/`, `reviews/`, `rating/`, `critic-d/`: raw judging, code reviews, bug re-rating and d's own critiques.
- `runs-notes.md`: what went wrong in both rounds.
- `make-kit.mjs`, `round2/kit-*.json`, `critic-kit.py`, `media.mjs`, `metrics-table.py`, `judging-table.py`: the scripts.
- `round2/scores-pooled.json`: run `round2/pool.py <empty folder>`, then `score.mjs <folder>/key.json <out.json> <folder>/*-batch*.json`.
- `page/index.html`, `page-data-2.py`, `page-ai-2.json`, `round1/page-data.json`: the comparison page. `page-data-2.py` writes `page/data.json`; images and videos aren't included.

## Run the judging again
1. Capture every variant back to back on a quiet machine.
2. Build numbered left/right sheets and a key. Move the sheets away from the key before a judge sees them. Include an identical pair, a subtle planted defect and the current screen as controls.
3. One agent per lens and batch. Never put both orders of a pair in one context.
4. Score. If a control is wrong, throw the round away.
