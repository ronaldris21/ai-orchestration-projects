# Decision instructions: what goes into ai-setup
You have no history with this project, on purpose. `ai-setup` is a reusable plugin: agents, skills, rules and scripts that a team of AI agents uses to build any product, mostly web apps in TypeScript/React, sometimes plain HTML. Decide what it should take from an experiment on UI quality.

The experiment: one frozen brief (redesign a calendar page), five builds on the same model, each with one difference in approach:
- control: a plain builder with a detailed brief and self-review;
- a: the builder reads Anthropic's `frontend-design` skill first;
- b: the builder runs Impeccable (a design-lint binary plus critique and polish prompts);
- c: the builder uses ready-made parts (shadcn registry, `react-day-picker`);
- d: a plain builder plus a separate critic agent that sees only screenshots, at most two rounds.

You get an evidence folder: gates and metrics, costs, CI cost, code reviews, blind judging (with its controls and agreement figures), the tool survey, and the KPI file with the frozen scorecard. Read only that folder. Evidence comes first; the survey's claims about tools are other people's claims.

Rules:
- Score each approach on the frozen scorecard (weights in `kpis.md`), show the arithmetic, and repeat it with the largest weight moved by 5 points either way.
- There was one build per approach. By the frozen rule nothing can be `adopt`; the most a tool can get is `trial`. A difference that one more build could reverse isn't a finding. Say which differences are that weak.
- Weigh cost: tokens, wall time, review rounds, CI time, a new dependency to maintain.
- The owner's taste picks the calendar for this one app. It isn't evidence for ai-setup, and neither is which design you like.
- Separately from the tools, look at what all five builds got wrong or needed. A rule, check or script that would have caught it can be worth more than any tool. Those don't need a build count: judge them by whether the evidence shows the failure and whether a machine can enforce the fix.
- Prefer something a script or hook enforces over a sentence that asks agents to be careful.
- It must work for any project: name what is generic and what a project has to supply.

Write to the path you're given, at most 900 words:
1. Verdict per approach: adopt / trial / reject, score, the one fact that decided it, and what would change your mind.
2. What to add to ai-setup now, at most 6 items, most valuable first: what it is, where it lives (agent, skill, rule, script, hook), the evidence line it rests on, how it's enforced, its cost per UI ticket.
3. What not to add, and why.
4. The default UI flow you'd run for a new UI ticket, and the optional "show the user several designs" flow for a project's start, with the number of variants and the expected cost.
5. The three weakest points of this experiment, and the smallest next run that would settle the most.
