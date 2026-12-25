# Decision after round 2

**Trial the separate critic. Reject the other three. Machine checks matter more: all five builds shipped the same behavior bugs.**

## 1. Verdicts

Points = weight × score (0–5) ÷ 5.

| | Quality 35 | Cost 20 | Consistency 15 | Human help 10 | Dependencies 8 | Portability 7 | Upkeep 5 | Total | Quality at 30 / 40 |
|-|-|-|-|-|-|-|-|-|-|
| control | 0 | 20 | 6 | 6 | 8 | 7 | 5 | 52.0 | 56.0 / 48.0 |
| a | 0 | 20 | 6 | 6 | 8 | 5.6 | 4 | 49.6 | 53.4 / 45.8 |
| b | 7 | 20 | 9 | 6 | 3.2 | 5.6 | 2 | 52.8 | 55.3 / 50.3 |
| c | 0 | 20 | 6 | 6 | 4.8 | 2.8 | 3 | 42.6 | 45.9 / 39.3 |
| d | 14 | 16 | 3 | 6 | 8 | 5.6 | 3 | 55.6 | 56.8 / 54.4 |

- **Quality** averages both rounds: d scored 0 then 4, b 0 then 2. One point less for d's round 2 gives 52.1, a reject.
- **Consistency** follows the swing in win share.
- **Human help** is equal: interventions were harness faults.
- Under 55 is a reject, applied before the "under three runs means trial" rule.
- No build met the 24 px target gate on every round 2 screen.

| | Verdict | Deciding fact: chance of beating control, rounds 1 and 2 | Would change my mind |
|-|-|-|-|
| a `frontend-design` | reject | 0.33, 0.41: never ahead overall | Winning on a landing page (untested) |
| b Impeccable | reject, marginal | 0.29, 0.63 (0.45–0.80): not separable, plus a binary, hooks and telemetry | Its detector catching what our scripts miss |
| c ready-made parts | reject | 0.03, 0.42; up to 26 KB more JS | A clear win without cut-off controls |
| d critic | **trial, marginal** | 0.11, then 0.92 (0.83–0.98), at 1.4× output tokens | Not beating its own pre-critic version |

**The rounds agree:** a and c never beat control overall; self-review misses visible defects; good looks don't mean correct behavior. In round 2, d introduced 9 bugs and control 10.

**They contradict on d and control.** Likeliest reasons:
- d: round 2's critic priced each change and listed what must stay; round 1's requested boxed "+" buttons the judges disliked. But d's draft already put data high before any critique, so builder luck may explain part.
- control: colliding chart labels and a cut legend on Reports.

**Bias:** d's critic shared the second critique's rubric, so I ignored that table. d also got extra fixing passes; control had read round 1's judged flaws. Overall judge agreement was 0.21, below the 0.667 bar.

**One more build could reverse:** d's trial, b against control, and all cost gaps except the critic's overhead.

## 2. Add now

Scripts use no model tokens; their CI time is unmeasured. Bugs were found by reading code, so reproduce each first.

1. **Behavior check** (Playwright script, CI gate; CLK-312: **change**, raise priority). Focus survives when its control disappears and never moves while typing; Escape keeps drafts; forms reset after success; a refused action never reports success; Tab follows visual order.
   - *Evidence:* `bugs.md` B01, B09, B11 and B12 (B12 predates them) in 5 of 5 builds; B07 in 4.
2. **Seeded-data check** (same script; CLK-311: **change**). Round 2's harness passed 36 of 36 scenes while a's cut phone names made people look identical. Add: different items must not show the same text or accessible name; numbers and selected values are never cut; chart marks count as targets.
   - *Evidence:* B05 (months without years) and small phone chart targets, 5 of 5.
3. **Removed-assertion gate** (script, PR check; **new**). Each deleted assertion needs a named replacement or an accepted reason.
   - *Evidence:* all five dropped the "touching slices" color test despite instructions; three shipped B18.
4. **Scenes before building** (template, dispatch refusal; CLK-313: **keep**, add scenes): item in several groups, past and multi-year ranges, permission lost midway, second submit.
   - *Evidence:* B04 came from our own brief. *Cost:* one short section.
5. **Code review with a fixed bug list** (reviewer agent, merge hook; CLK-314: **change**, screenshots go to the critic).
   - *Evidence:* single reviewers reported B01, B05, B09 and B11 in only 9 of 20 cases. *Cost:* 170–186k context tokens.
6. **Critic trial** (agent). It sees screenshots and the rubric, prices each change, and lists what must stay. The builder may decline. One round; a second only for a severity 3 finding.
   - *Run:* the next three `ui: true` tickets that change layout. Three lenses blind-judge before against after, both orders; flips tie.
   - *Ends:* at the third lens verdict that isn't a win (of nine), reject. *Cost:* two rounds added about 40% output tokens.

**Generic:** scripts, template, agents. **Project supplies:** URL, seed, scenes, flows, item IDs.

## 3. Don't add

- **Impeccable, `frontend-design`, a library rule:** see verdicts.
- **AI judges as a gate:** agreement is too low.
- **More "check your work" sentences:** builders already had them.

## 4. Flows

**Default ticket:** brief with scenes → plain builder → scripts → critic (trial tickets only) → scripts → code review → fix → QA → baselines. Control used 158k output tokens for one page, 218k for round 2.

**Project start, optional** (CLK-315: **change**, drop the `frontend-design` trial): three plain builders, one key screen, three written directions. Scripts run on all; the owner picks live. About 475k output tokens.

## 5. Weakest points and next run

1. One build per approach per round, on different pages.
2. d's gain mixes critic, extra passes and a strong first draft.
3. Judges saw stills; bugs were read, not run.

**Next run, no new builds:** blind-judge d's round 2 commits: a33d360581c3, d78d9aed373b, 907ce47bc02b. Then run items 1–2 on all five branches; they must catch B01, B05, B09, B11 and B12.
