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

## v2.0, round 2: Projects, Team, Reports (frozen before any arm of round 2 started, 2026-12-24)
**Gates** (an arm that fails one is shown with the failure named):
- no serious or critical axe rule that today's page doesn't have; 0 targets under 24 px;
- nothing sticks out of the window or its container at 375 or 1440 px;
- every seeded project, member and entry of the page is found, readable and clickable, or on another page the pager reaches;
- the positions in brief item 15; layout shift on load ≤ 0.1;
- flows P1, P2, T1, T2, R1, R2, R3 complete;
- the existing browser specs pass, with every changed step listed in the PR;
- a member never sees another person's tracked time, and permissions are as before.

**Measured, not gates:** share of the first screen that shows data, clicks per flow, font sizes and text colors in use, first-load JavaScript per page, server time of `/projects` with 45 projects and 5,000 entries, lines changed, tokens, wall time.

**Judging:** as in round 1 (three lenses, pairs in both orders, planted defect, identical pair, today's version as a control), once per page: Projects, Team, Reports. A judge sees one page's pairs at a time. No single score hides a page: results are shown per page and pooled. The ranking is Bradley–Terry with bootstrap intervals, with Borda reported next to it this time.
**Held-out scenes**, unseen by the builders: judged screens use data the brief only describes.
**Then a critique**: a fresh critic scores every version of every page against the 12-point rubric and names what must be fixed before shipping. This one informs the owner and the final fixes; it isn't part of the ranking.
**What it can prove:** one build per approach and page. Round 1 (calendar) and round 2 (three pages) by the same five approaches give four pages per approach, but one builder run built three of them, so they aren't independent.

**v2.1, clarified 2026-12-24 after capturing today's pages (`docs/ux-bench/v0-pages/`), before any arm had captured or reported a result:**
- Targets under 24 px: the bars of a chart don't count, for any version. Today's 12-month chart has 52 of them, and a bar for each week can't be 24 px wide. The same numbers must be reachable another way, such as the table.
- Detailed at 375 px (brief item 20): a row's description, project and duration must all lie inside the window without scrolling sideways. The capture tool doesn't check the duration yet; the judged run does, on every version alike.
