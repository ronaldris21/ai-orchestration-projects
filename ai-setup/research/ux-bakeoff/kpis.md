# CLK-242 benchmark and KPIs (frozen before the runs)

Two separate decisions, two separate scorecards.

## 1. UI pick (owner's taste is final)
**Hard gates.** An arm that fails any of these is shown but not judged:
- axe serious or critical = 0;
- contrast ≥ 4.5:1 for text and ≥ 3:1 for UI;
- 0 targets under 24 px (WCAG 2.5.8);
- keyboard flow F5 completes;
- flows F1–F4 complete;
- block fidelity ±2 px;
- CLS ≤ 0.1;
- picker opens in ≤ 200 ms (lab);
- no new dependency with a high or critical advisory or an incompatible license.

**Measured (from `pnpm ux-bench`)**, compared against v0-baseline and the control arm:
- utilization of 1440x900;
- distinct font sizes (≤ 6) and colors (no raw values);
- 4 px spacing grid share (≥ 0.95);
- alignment share (≥ 0.85);
- motion in 100–500 ms;
- clicks and Tab presses per flow;
- route JS delta (≤ 50 KB; > 100 KB fails).

**Blind judges:** 3 Opus judges with different lenses:
- the user doing a task;
- a design lead;
- an accessibility reviewer.

How they judge:
- Arms are anonymized with random IDs; a script holds the key.
- Pairwise in both orders. A pair whose verdict flips with the order counts as a tie.
- Criteria: hierarchy, grouping and consistency, density and use of space, state coverage, calendar readability, plus overall ("ship to a paying user?").
- Controls: an identical pair must come out a tie, and a pair with a planted defect must find the defect. A judge who fails a control is discounted.
- Aggregation: Bradley–Terry with Borda as a cross-check, and agreement measured by Krippendorff α.

**The owner** sees the top 2 or 3 (screenshots, GIFs and the live branch preview) next to the numbers, and picks. Only that arm merges, after the normal review, QA and full CI.

## 2. ai-setup adoption (evidence, not taste)
**Hard gates:**
- the UI gates pass on the run;
- no account, secret or user data sent to an outside service;
- the license is compatible;
- it runs unattended;
- no critical supply-chain finding.

**Weighted score** (each dimension 0–5, total out of 100):

| Dimension | Weight |
|---|---|
| Quality lift vs control | 35 |
| Token and wall cost vs control | 20 |
| Consistency across runs | 15 |
| Human interventions | 10 |
| Dependency and supply chain | 8 |
| Portability to other projects | 7 |
| Maintenance | 5 |

**Decision:**
- **Adopt:** gates pass, the lift CI excludes "no better", and the score is ≥ 70.
- **Trial:** a score of 55–69, or fewer than 3 runs. Trial means re-test on the next UI ticket.
- **Reject:** a score under 55.
- A cheaper approach of equal quality wins.
- Sensitivity check: move each weight ±5.

Every arm has k = 1 in round 1, so round 1 can only produce trial verdicts. The top 2 arms get k = 3 more runs on a smaller sub-brief (the date picker alone) before anything is adopted.

## Arms (each differs from control in one thing)
| Arm | Differs by |
|---|---|
| control | brief → builder, no design tooling |
| A | plus Anthropic `frontend-design` skill (art direction and self-critique) |
| B | plus Impeccable detect, critique and polish loop (≤ 2 rounds, DO_NOT_TRACK=1) |
| C | library-first: official shadcn registry blocks plus `react-day-picker` |
| D | plus a separate critic agent reviewing screenshots against our rubric (≤ 2 rounds) |

## v1.2, frozen before variant D finished and before any judging (2026-12-24)
Added after seeing round 1 screenshots, so the new measures inform; they are not gates.
- **Held-out scenes**, the same for all, unseen by every builder: a packed week with a five-way overlap, a day with 14 entries, an empty week.
- **Hidden text**: entry texts cut short, and entry texts drawn under another element.
- **Pipeline cost per variant** (the owner asked for it): build time, output and cached tokens, wall time, critique rounds, independent review (blocking and non-blocking findings), calendar e2e time, visual-suite time, first-load JS. Times are the median of repeated runs taken in rotation, because load on the machine changes.
- **All variants captured back to back**, on the same build of the harness, the same seed and the same day.
- **Judges**: three lenses (person logging time on Opus, design lead on Opus, accessibility and legibility reviewer on Sonnet). Sonnet built every variant, so a self-preference can't favor one. Each agent gets a batch in which no pair repeats; the flipped order goes to a different agent with no shared context.
- **Controls in the batches**: identical pair (must tie), planted defect (the intact side must win), and today's calendar against a variant.
- **Limit**: batches, not one context per pair as the protocol wanted, to keep the cost sane.
- **k = 1 per approach.** Round 1 can say which screen is better. It can't prove an approach is better.
- The owner picks the UI. This file never names a winner for them.
