# UI bake-off, round 1 (2026-12-24, CLK-242)

**Covers round 1 only (one screen, the calendar). Round 2 (Projects, Team and Reports) started on 2026-12-24 and isn't included; its results may change these verdicts.** The variant PRs (#204 to #207, #211) will show round 2 work; the round 1 commits are in `runs.tsv`.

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

## Limits
- One build per approach, one screen, one builder model. Luck and approach can't be separated.
- Judges are models looking at pictures. Agreement on the overall question was low (alpha 0.29), and 6 of 30 verdicts (10 pairs, 3 judge lenses) flipped when left and right were swapped.
- The Borda cross-check planned in `kpis.md` wasn't run. The ranking rests on Bradley–Terry alone.
- "Blocks at their exact time" started from the drawn blocks, so entries that were never drawn didn't count. Code review found them.
- Everyone had the detailed brief, so its own effect is unknown.

## Files
- `decision-1.md`, `decision-2.md`: what two agents with no history decided from the evidence, separately.
- `kpis.md`: gates, metrics, weights and thresholds, fixed before judging. `methods-kpis.md`: the research behind them and the 12-point rubric. `tools.md`: the tool survey.
- `metrics.md`, `judging.md`, `ci.md`, `runs.tsv`: the results.
- `critic-prompt.md`, `review-prompt.md`, `judge-prompt.md`, `decide-prompt.md`: the instructions each kind of agent got.
- `score.mjs`: turns verdict files and the key into the ranking. It also lists failed controls, but still writes the ranking, so read that line first. The intervals move by up to 0.03 between runs, because the resampling has no fixed seed.

Raw evidence (every verdict, review and measurement, the key, the capture and kit scripts, the page) isn't shipped with the plugin. It is in [commit 6392ffe78371](https://github.com/ronaldris21/ai-orchestration-projects/tree/6392ffe78371/ai-setup/research/ux-bakeoff) on `x/CLK-242-judging`.

## Run the judging again
1. Capture every variant back to back on a quiet machine.
2. Build numbered left/right sheets and a key. Move the sheets away from the key before a judge sees them. Include an identical pair, a subtle planted defect and the current screen as controls.
3. One agent per lens and batch. Never put both orders of a pair in one context.
4. Score. If a control is wrong, throw the round away.
