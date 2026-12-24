# UI bake-off, round 1 (2026-12-24, CLK-242)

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
- Judges are models looking at pictures. Agreement on the overall question was low (alpha 0.29), and 6 of 30 pairs flipped when left and right were swapped.
- "Blocks at their exact time" started from the drawn blocks, so entries that were never drawn didn't count. Code review found them.
- Everyone had the detailed brief, so its own effect is unknown.

## Files
- `kpis.md`: gates, metrics, weights and thresholds, fixed before judging. `methods-kpis.md`: the research behind them. `tools.md`: the tool survey.
- `arm-common.md`, `critic-prompt.md`, `review-prompt.md`, `judge-prompt.md`, `decide-prompt.md`: the instructions each kind of agent got.
- `metrics.md`, `judging.md`, `ci.md`, `runs.tsv`, `runs-notes.md`: the evidence. `round1/`: raw verdicts, reviews, metrics, the key, and the two decisions.
- `recapture.sh`, `make-kit.mjs`, `score.mjs`, `pipeline-time.sh`, `wait-for-ci.sh`, `media.mjs`, `page-data.py`, `page/`: the tools, in the order they run. They assume Hourglass's bench (`x/CLK-242-judging`); CLK-315 makes them generic.
- The screenshots and videos (9 MB) are left out of git.

## Rerun the judging
1. Capture every variant back to back with `recapture.sh`, on a quiet machine.
2. `make-kit.mjs` builds numbered left/right sheets and a key. Move the kit away from the key before a judge sees it.
3. One agent per lens and batch. Never put both orders of a pair in one context.
4. `score.mjs` checks the controls first. If one is wrong, throw the round away.
