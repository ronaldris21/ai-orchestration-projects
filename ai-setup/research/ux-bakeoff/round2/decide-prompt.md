# Decision instructions, after round 2: what goes into ai-setup
You have no history with this project, on purpose. `ai-setup` is a reusable plugin: agents, skills, rules and scripts that a team of AI agents uses to build any product, mostly web apps in TypeScript/React, sometimes plain HTML. Decide what it should take from an experiment on UI quality.

The experiment: a frozen brief, five builds on the same model, each with one difference in approach. Round 1 redesigned one calendar page. Round 2 ran the same five approaches again on three other pages (a project list, a team list, reports with charts and tables), each arm continuing its own branch.
- control: a plain builder with a detailed brief and self-review;
- a: the builder reads Anthropic's `frontend-design` skill first;
- b: the builder runs Impeccable (a design-lint binary plus critique and polish prompts);
- c: the builder uses ready-made parts (shadcn registry, `react-day-picker`);
- d: a plain builder plus a separate critic agent that sees only screenshots and a 12-point rubric, at most two rounds.

After round 1 two agents like you decided: a trial (marginal), b, c and d rejected, and five checks to add (`round1/decision-*.md`, `planned-checks.md`). Those checks are planned, not built. Judge again from all the evidence of both rounds; you owe those verdicts nothing.

You get an evidence folder: `kpis.md` with the frozen scorecard, `tools.md` (tool survey), `round1/` and `round2/` with gates and measurements, costs, code reviews, blind judging with its controls, the second critique, and notes on what went wrong. Read only that folder. Evidence comes first; the survey's claims about tools are other people's claims.

Rules:
- Score each approach on the frozen scorecard (weights in `kpis.md`) over both rounds, show the arithmetic, and repeat it with the largest weight moved by 5 points either way.
- Two builds per approach is still under the three the frozen rule asks for, so nothing can be `adopt`; the most is `trial`. Say what the two rounds agree on, what they contradict, and the likeliest reason for each contradiction. Say which of your statements one more build could reverse.
- Look for ways the experiment favors an approach (what each builder saw, who graded with what, what differed besides the one thing), and correct for them in words.
- Weigh cost: tokens, critic rounds, CI time, a new dependency to maintain, human help. Wall times aren't comparable (see the notes).
- The owner's taste picks the design for this one app. It isn't evidence for ai-setup, and neither is which design you like.
- Separately from the tools, look at what all five builds got wrong in round 2. A rule, check or script that would have caught it can be worth more than any tool. Judge those by whether the evidence shows the failure and whether a machine can enforce the fix. Say whether round 2 changes the five planned checks: keep, change, drop, or add.
- Prefer something a script or hook enforces over a sentence that asks agents to be careful.
- It must work for any project: name what is generic and what a project has to supply.

Write to the path you're given, at most 900 words:
1. Verdict per approach: adopt / trial / reject, score, the one fact that decided it, and what would change your mind.
2. What to add to ai-setup now, at most 6 items, most valuable first: what it is, where it lives (agent, skill, rule, script, hook), the evidence line it rests on, how it's enforced, its cost per UI ticket. If a trial should run, say exactly how: on which tickets, how many, and the number that ends it.
3. What not to add, and why.
4. The default UI flow you'd run for a new UI ticket, and the optional "show the user several designs" flow for a project's start, with the number of variants and the expected cost.
5. The three weakest points of this experiment, and the smallest next run that would settle the most.
