# Decision after round 2: checks first, one trial (the critic)

## 1. Verdicts

Points = weight × score (0–5) ÷ 5. Quality averages both rounds; a round whose interval includes 0.5 or lies below it earns 0.

||Quality 35|Cost 20|Consistency 15|Interventions 10|Dependencies 8|Portability 7|Upkeep 5|Total|Quality at 30 / 40|
|-|-|-|-|-|-|-|-|-|-|
|control|0|20|6|10|8|7|5|**56.0**|60.3 / 51.7|
|a|0|20|6|10|8|5.6|4|**53.6**|57.7 / 49.5|
|b|0|20|9|10|3.2|5.6|2|**49.8**|53.6 / 46.0|
|c|0|20|6|10|4.8|2.8|3|**46.6**|50.2 / 43.0|
|d|14|16|3|8|8|5.6|3|**57.6**|59.0 / 56.2|

d's quality is (0 + 4) ÷ 2. Consistency is my reading of the swing between rounds. Setup-caused interventions aren't charged. No build met the small-target gate on every screen.

||Verdict|Deciding fact: chance of beating control, rounds 1 and 2|Would change my mind|
|-|-|-|-|
|control|default|Only d ever beat it|d passing its trial|
|a|reject, marginal|0.33, 0.41|A clear lift|
|b|reject|0.29, 0.63 (0.45–0.80), plus a binary and hooks; crediting 0.63 gives about 59, a trial|A clear lift|
|c|reject|0.03, 0.42|A clear lift|
|d|**trial**|0.11, then 0.92 (0.83–0.98), at 1.40× output tokens|Section 2, item 5|

**Both rounds agree:** a and c show no lift; d costs about 40% more; every build needed fixes after review.

**They contradict on d (fourth, then first) and control (first, then middle).** Likeliest reasons: different pages, one build each, and a changed critic. Round 2's critic priced most changes in space or taps; round 1's asked for the "+" buttons judges disliked.

**Corrections:**
- d got extra revision rounds, so "separate critic" and "more revision" are mixed.
- Critic and judges both worked from stills. In code, d introduced 2 high bugs to control's 1 (without B04, which came from the brief).
- Control had read round 1's results, which strengthens d's lead.
- Pooled judge agreement was 0.21; only Reports (0.77) clears the 0.667 bar.

**One more build could reverse** d's trial, the rejections of a and b, and any ranking, but not d's extra cost.

## 2. Add now

1. **Action check** (Playwright script, CI gate; expands CLK-312). Does each action twice, with a server refusal, and by keyboard. Fails if a risky choice carries over, a refusal shows success, focus is lost or stolen, or Tab order differs from visual order.
   - *Evidence:* `bugs.md` B01, B09, B11 in five of five; B07 in four.
   - *Cost:* seconds of CI (unmeasured).
2. **Test ledger** (script; a hook blocks review). Every acceptance item names a test; every deleted assertion names its replacement or reason.
   - *Evidence:* all five reviews report no browser test for archive Undo, and a dropped slice-color assertion. Colors then repeated in three designs.
   - *Cost:* a few lines.
3. **Stricter seeded-item check** (same script; CLK-311). Also fails when shortened names become identical, a selected value is cut, or texts overlap, chart labels included.
   - *Evidence:* a cut 33 phone texts on Team, c showed "All clien", control's chart dates collided.
   - *Cost:* seconds of CI.
4. **More required scenes** (ticket template; dispatch refuses without them; CLK-313): past year, range over two years, more groups than colors, item in several groups, permission lost mid-visit.
   - *Evidence:* B04, B05, B09 in five of five, while all 36 scenes passed.
   - *Cost:* a short section.
5. **Critic trial** (new agent, screenshots only). The next three `ui: true` tickets that change a layout, at most two rounds. Findings state their cost; the builder may decline. Blind-judge before against after.
   - *Rejected at:* the second ticket "after" doesn't win, or median extra output above 50%.
   - *Adoptable if:* it wins all three, pooled chance ≥0.65, interval above 0.5, score ≥70.
   - *Cost:* 67–84k output tokens per ticket, plus judging.

**Generic:** scripts, template, critic prompt. **Project supplies:** URL, seed, item IDs, actions, how to force a refusal, scenes, assertion pattern.

**Planned checks:** change 311, 312, 313 as above. Change 314: screenshots go to the critic; keep the "user confirmed" line. Change 315: drop `frontend-design`. Add the ledger.

## 3. Don't add

- **`frontend-design`, Impeccable, a library rule:** no proven lift.
- **More reviewers:** each review found on average 44% of the five bugs every build introduced.
- **AI judges as a gate:** agreement is too low.

## 4. Flows

**Default:** brief with scenes → plain builder → checks and ledger → critic (trial tickets only) → code review → fix → checks → QA. Control's builds took 158k and 218k output tokens.

**Project start, optional:** three plain builds of one key screen, each with a different written direction; run the checks; the user picks from live pages; only the winner gets reviewed. About 475k output tokens.

## 5. Weakest points and next run

1. Two builds per approach, on different pages; round 2's three pages share one build.
2. Critic and extra revision aren't separated.
3. The 23 bugs come from reading code; none was run.

**Smallest next run, no new builds:** blind-judge d at `a33d360581c3` (before its critic), `d78d9aed373b` and `907ce47bc02b`. Run item 1 on all five branches: it must fail each on B01, B09 and B11, or the check or the bug report is wrong.
