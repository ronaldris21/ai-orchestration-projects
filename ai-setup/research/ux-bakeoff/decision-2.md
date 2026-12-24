# Decision: what ai-setup takes from the UI experiment

**Add checks, not design tools.** No approach beat the plain builder. All five builds hid or covered short entries, and the gates passed them.

## 1. Verdicts

Points are weight × score ÷ 5. Everyone also gets 0 of 35 for quality (the survey's anchors give 0 for "none or worse") and 7.5 of 15 for consistency, the midpoint, because one build can't show it.

| |Cost 20|Interventions 10|Dependencies 8|Portability 7|Upkeep 5|Total|Quality weight 30, 40|
|---|---|---|---|---|---|---|---|
|control|20|10|8|7|5|**57.5**|61.9, 53.1|
|a|20|10|8|5.6|4|**55.1**|59.3, 50.9|
|b|20|10|3.2|5.6|2|**48.3**|52.0, 44.6|
|c|20|10|4.8|2.8|3|**48.1**|51.8, 44.4|
|d|16|4|8|7|4|**46.5**|50.1, 42.9|

Machine restarts aren't counted. Other weights rescale when quality moves.

- **a, `frontend-design`: trial, marginal** (under 55 at quality 40). Its chance of beating control is 0.33 (0.07–0.65): not separable. *Would change it:* three builds each.
- **b, Impeccable: reject.** 0.29 (0.09–0.62), plus a binary, hooks and telemetry to maintain. *Would change it:* its detector catching what our checks miss.
- **c, ready-made parts: reject as default.** 0.03 (0–0.09), and 26 KB more JS than control. *Would change it:* winning a rerun without its clipped End field.
- **d, critic: reject as standing step.** 0.11 (0.03–0.27) for 1.42× output tokens. *Would change it:* beating its own pre-critic version.

One more build could reverse any quality order here, the lower costs of a and c, and the blocking-finding counts. Only d's extra cost is structural.

## 2. Add now

Items 1–3 share one Playwright script, run before review and in CI. Per ticket: almost no tokens, and under a minute of CI (my estimate).

1. **Seeded-data check (script, CI gate).** Starts from the seeded items, not from what is drawn. Each must be found, uncovered and clickable on its own; only items the scene marks as groupable may sit inside an "N entries" box. Zero items checked fails.
   - *Evidence:* all five builds fail on very short entries, yet "blocks at their exact time" passes at 100%.
2. **Cut-off check (same script).** Opens every dialog and popover at phone and desktop widths. Fails on controls outside their container and on sliced or covered text. Ellipsis is only reported.
   - *Evidence:* c's clipped field and a's sliced text were in the builders' own captures; self-review didn't report them.
3. **Focus and draft check (same script).** Keyboard activation must not drop focus to the page body. Escape on a nested question must keep the draft.
   - *Evidence:* code review found lost focus in all five builds and lost drafts in three.
4. **UI brief with scenes (template; a script refuses to start a UI ticket without it).** Lists flows and scenes: empty, typical, packed, shortest beside longest, longest text, in progress.
   - *Evidence:* no builder's tests or captures had the failing cases. *Cost:* one short file, unmeasured.
5. **Independent code review (reviewer agent; merge script blocks on open blocking findings).** Each blocking finding gets a failing test first. The reviewer also gets the captures and lists defects only, no redesign ideas; untested.
   - *Evidence:* it found blocking defects in all five builds, including d saving overlaps without asking. *Cost:* 170–186k context tokens and about 100 s, plus images.

**Generic:** script, template, gates (they test a URL, so plain HTML works). **Project supplies:** URL, start and seed commands, scenes, flows, and a stable ID on each data item.

## 3. Don't add

- **Impeccable, a component-library rule, a standing critic:** see verdicts. Two critic-driven fixes made something worse, and judges disliked the "+" buttons it requested.
- **AI judges as a gate:** they passed 18 of 18 controls, but agreement on "overall" was 0.29; the survey's bar is 0.667.
- **"Check your screenshots" rules:** self-review already failed.
- **A spacing-grid gate:** a and c missed the target, but nothing links that to user harm.

## 4. Flows

**Default UI ticket:** brief and scenes → one plain builder → script → review → fix → script → visual baselines updated once.
Expected, from control: 158k output tokens, 17M cached reads and 61 minutes, plus review and fixes.

**Project start, optional:** three variants of one key screen, same brief, different layout directions. One reads `frontend-design`, which is its trial. Run the script on all three; fix or label failures. The user picks from live pages. Only the winner gets review and baselines.
Expected: 390–475k output tokens, 40–54M cached reads, 36–61 minutes in parallel. Three is my judgment.

**Skeptics' changes:** the token skeptic cut judges, the critic and losers' reviews. The quality skeptic added item 3 and the reviewer's captures.

## 5. Weakest points and next run

1. One build per approach, one screen, one builder model: normal variation is unknown.
2. The gates missed the worst defect, and no judge saw those scenes.
3. Every build had the detailed brief, so its contribution is unknown.

**Smallest next run, no new builds:** run the new script on the five existing branches. It must fail all five on short entries, or the script is wrong. Then blind-judge d before and after its critic, if the earlier commit still runs. If `frontend-design` still matters, add three builds each of control and a on a smaller screen.
