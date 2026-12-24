# Decision: what ai-setup takes from the UI experiment

**No design tool or critic loop earned a default place. Keep the plain builder with a detailed brief, and add checks for the defects all five builds shipped.**

## 1. Verdicts

Points earned (0–5 score × weight ÷ 5):

| | Quality 35 | Cost 20 | Consistency 15 | Interventions 10 | Dependency 8 | Portability 7 | Upkeep 5 | Total | Quality at 30 / 40 |
|-|-|-|-|-|-|-|-|-|-|
| control | 0 | 20 | 7.5 | 6 | 8 | 7 | 5 | 53.5 | 57.6 / 49.4 |
| a | 0 | 20 | 7.5 | 10 | 8 | 5.6 | 5 | 56.1 | 60.4 / 51.8 |
| b | 0 | 20 | 7.5 | 6 | 3.2 | 5.6 | 2 | 44.3 | 47.7 / 40.9 |
| c | 0 | 20 | 7.5 | 6 | 4.8 | 2.8 | 3 | 44.1 | 47.5 / 40.7 |
| d | 0 | 16 | 7.5 | 6 | 8 | 5.6 | 3 | 46.1 | 49.6 / 42.6 |

Other weights rescale to 100. Quality is 0 because nothing beat control. Consistency is unmeasured, so all get 2.5 of 5; no value lifts b, c or d to 55. The frozen rule also calls any approach with under 3 runs a trial; I applied its under-55 reject line first.

| | Verdict | Deciding fact (chance of beating control) | Would change my mind |
|---|---|---|---|
| control | keep as default | Nobody beat it | An approach whose interval stays above 0.5 over 3 builds |
| a: `frontend-design` | **trial**, marginal | 0.33 (0.07–0.65), but won hierarchy 12-0-0 | No lift over 3 builds: reject |
| b: Impeccable | **reject** | 0.29 (0.09–0.62), plus a binary, hooks and telemetry | A lift over 3 builds; scoring "inseparable" as 2, not 0, gives 58.3 (trial) |
| c: library | **reject** | 0.03 (0–0.09); clipped End field | Winning with that defect fixed |
| d: critic | **reject** as built | 0.11 (0.03–0.27) at 1.42× output tokens | A critic that only reports defects, and wins |

**One more build could reverse:** a's trial status (its intervention lead is one restart notice), a against b, either against control, and every token or time saving. c and d clearly lost as builds, not as approaches.

## 2. Add now

1. **Rendered-content gate** (script plus Playwright helper). From seeded data, every item can be found, read and clicked; no sliced or covered text; no control outside its container.
   - *Evidence:* `metrics.md`, "A hole in this benchmark"; a's sliced text and c's End field went unreported in the builders' own captures.
   - *Enforced:* pipeline step that blocks review.
   - *Project supplies:* routes, selectors, seed IDs, allowed groupings.
   - *Cost:* no model tokens; budget 15 s (unmeasured).
2. **Worst-case scenes, fixed before building** (ticket template, script): empty, tiny beside large, several tiny, heavy overlap, longest text, last slot, active item.
   - *Evidence:* "No builder's own tests or captures had these cases."
   - *Enforced:* the ticket can't start without a fixture or exemption per class.
   - *Project supplies:* data. *Cost:* a short ticket section.
3. **Checks must prove they can fail** (rule, enforced by the test runner). Zero matches fails; each gate ships a known-bad fixture.
   - *Evidence:* the position check "returned nothing" on the short-entry week.
   - *Cost:* seconds.
4. **Independent code review before merge** (reviewer agent plus hook).
   - *Evidence:* all five passed the UI gates, then got "fix first" with 1–4 blocking findings, including d saving overlaps unasked.
   - *Enforced:* the hook refuses open blocking findings or a stale review.
   - *Cost:* about 100 s, 170–186k context tokens.
5. **Focus and draft tests** (Playwright helper). Focus never falls to the page body; Escape on a nested question keeps the draft.
   - *Evidence:* reviews report these in 5 and 3 of 5 builds, from reading code; reproduce first.
   - *Enforced:* e2e. *Project supplies:* interactions. *Cost:* seconds (unmeasured).

## 3. Don't add

- **Impeccable:** no measured lift, largest supply-chain surface.
- **Library-first rule:** stack-specific.
- **Critic loop:** two round-1 fixes made something worse.
- **Blind judging per ticket:** 78 comparisons couldn't separate the top three.
- **4 px spacing gate:** a scored 189 of 319 and still won hierarchy.

## 4. Flows

**Default ticket:** brief with scenes → one plain builder with self-review → gates and e2e → code review → fix and rerun → QA → update visual baselines. Control took 158k output tokens, 17M cached reads and 61 minutes, before review and fixes.

**Project start, optional, 3 variants:** one plain, two using `frontend-design` with different written directions. Build one screen, gate all three, and let the owner pick from live pages. Expect up to 450k output tokens and about an hour in parallel.

## 5. Weakest points and next run

1. **One build per approach:** luck and approach can't be separated.
2. **Measurement missed real failures:** gates passed hidden entries, judges saw eight stills, overall agreement was low (alpha 0.29).
3. **d tested one critic prompt:** it demanded "one concrete change" per finding, and the builder applied all ten.

**Smallest next run:** first run item 1 on the five existing builds; it must flag the known short-entry failures, a's sliced text and c's End field. Then build the date picker six times, three control and three a, with items 1–3 active (at most 910k output tokens). If a's interval still includes 0.5, reject it.
