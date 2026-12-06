# Analysis: "The Multi-Agent Architecture That Actually Ships" (Luke Alvoeiro, Factory, AI Engineer Europe 2026)

Written 2026-12-06. Source: `https://ai.engineer/talks/ow1we5PzK-o-production-multi-agent-architecture.md` (transcript read). Chosen as best fit among results found for roles in agent software teams: it is the only one with a measured orchestrator / worker / validator split and failures reported. It has no PM, architect or designer agents; for those roles we rely on our own run. Others seen but not read: Kevin Hou (Google DeepMind, per-task generated roles), Mike Spitz (PFF, a QA agent after staging). Compared against `ai-setup/` agents, orchestrate and TEAM.md.

## Thesis
The bottleneck is human attention, not model intelligence. Humans decide what to build; an orchestrator plans features, milestones and a **validation contract**; workers build one feature each from clean context; separate validators check milestones. Missions run up to 16 days. One line: "Tests written after implementation don't catch bugs. They confirm decisions."

## Claims that hold up
- **The contract comes before code**, written independently of the implementation (hundreds of assertions). Our high-risk Plan has a test plan; ordinary tickets get the builder's own tests.
- **Validators are separate** and of two kinds: scrutiny (tests, types, lint, review) and user-testing (launch the app, QA-style). That is our reviewer plus QA split.
- **Code-changing work runs serially; only read-only work is parallel.** Parallel implementers caused conflicts, duplicated work and inconsistent architecture. Our most frequent finding class is `stale-base` (5x), and we capped builders at `maxBuilders` 3 with a merge frontier for this reason.
- **Structured handoffs** with commands and exit codes, and workers commit so the next starts from a working tree.
- **Measured cost:** validation was 37.2% of time in their Slack example; implementation 60.5%. Validation spend is normal, not waste.

## Claims that argue against this setup
- **Builder-written tests confirm decisions.** builder.md step 4 has the builder write tests for its own criteria, the very pattern the quote criticizes.
- **Parallelism is the weak spot.** Their answer is serial; ours is three builders. We keep it because `touches:` mostly separates tickets, but overlap rules are prose ("avoid running two builders whose tickets touch the same files").
- **Evidence is one vendor's product and one example**; validation never passed first time there, and a 30-day run is an expectation, not a result. It does not show that more roles beat fewer: our architect is Opus only for risk tickets, which is the cheaper route.
- **They have no PM or designer.** Nothing here supports or refutes those roles; keep the PM (inbox → tickets) and the designer for UI only.

## Changes (max 3)
| # | Change | Exact place | Existing tool | Token / quality effect |
|---|---|---|---|---|
| 1 | **Overlap hold by script.** `bin/ai-overlap` compares `touches:` of every `in-progress`/`in-review` ticket against a candidate and exits 1 on overlap; the orchestrator holds dispatch (or stacks the ticket) and logs `held dispatch: overlap`. Missing `touches:` counts as overlap | new `bin/ai-overlap`; `skills/orchestrate/SKILL.md` "Picking work" and step 2; pm.md must fill `touches:` | `touches:` field, `ai-risk` parsing, `ai-fresh-base` | Zero tokens. Aims at the top repeat class (`stale-base`) and merge-frontier waste |
| 2 | **Architect commits failing tests for high-risk tickets.** The Plan's test plan becomes red test files (at least the guard-bypass test) on the ticket branch, written before the Sonnet builder starts; the builder may add tests but not edit those. Reuses `bin/ai-test-edits` from the Sumner analysis to enforce | `agents/architect.md` step 2 (Test plan); `agents/builder.md` step 3; `skills/orchestrate/SKILL.md` step 2 | architect (Opus, already writing the Plan), pstack `tdd` | Adds about 3-5k Opus output tokens on a ticket that already costs 4.3 review rounds on average (CLK-2/3/34), each round 130-180k tokens in the old setup. Quality: an oracle the builder did not write |

Not proposed: a new validator agent, per-task generated roles, a 16-day mission mode.
