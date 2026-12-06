# Analysis: "Your Sub-Agents Are a Distributed System. Treat Them Like One." (Girish Konda, Microsoft, AI Engineer 2026)

Written 2026-12-06. Source: `https://ai.engineer/talks/DxP5aW4VknQ-your-sub-agents-are-distributed-system-treat.md` (transcript and slides read). Compared against `ai-setup/` orchestrate, TEAM.md, agents, bin.

## Thesis
An orchestrator that delegates to concurrent workers sharing state and calling real systems is a distributed system, and a "string in, string out" call hides failures. He proposes SAFE: **S**ourced reads (each fact carries claim, source, `as_of`, `read_at`, `used_at`), **A**t-most-once effects (single-use approval per write, read back by ID after a lost reply, fencing tokens), **F**an-out budgets (gate cold starts, reserve capacity before starting), **E**xplicit outcomes (positive, negative, not established, stale, unknown, escalated), with code, not the model, validating each result. Closing line: "Treat every hand-off as a network call."

## Claims that hold up
- **A confident reply can be unsupported.** His three investigations all returned "Benign 0.94". Our reviewer, QA and builder reports are 8-line verdicts, and the orchestrator reads only the verdict unless FAIL (orchestrate, Token budget). The cheap defense is a verdict that must name its evidence.
- **"Checked and got no" is not "could not check".** qa.md already has INCONCLUSIVE; builder reports have no equivalent.
- **Do not replay a write after a lost reply; read it back.** Our CLK-17 incident (a builder idle with a conflicting draft PR, then reassignment, orchestrate step 5) is that exact risk: two builders on one branch or PR.
- **Dirty reads.** Three agreeing artifacts from one unmeasured source are not a quorum. We already counter with SHA-keyed proof ("trust a pass recorded at the same SHA") and fresh agents for gates.
- **Numbers recomputed by code** (10/1000 vs 6/600 are both 1%). Our counterpart: the CI record is machine-written.

## Claims that argue against this setup
- **Most of SAFE is overbuilt for us.** We have one orchestrator, file-based tickets, a lease pool (`ai-slot`), a Postgres advisory deploy lock and `--match-head-commit` merges. Fencing tokens, `as_of`/`used_at` timestamps and a quorum model buy almost nothing; his own limits slide says SAFE gives no exactly-once delivery or rollback, and it fits poorly for human-reviewed drafts.
- **Freshness checks add reads and refusals that each need an owner.** Adding them everywhere raises tokens without a failure on record.
- **It is not about roles or quality of code**; it is about handoff plumbing, which is mostly files and scripts here.

## Changes (max 3)
| # | Change | Exact place | Existing tool | Token / quality effect |
|---|---|---|---|---|
| 1 | **Read back before reassign.** When a stuck builder's ticket is reassigned, first stop the old session, then run `gh pr list --head t/<ID>-<slug> --json number,isDraft,headRefOid` and `git ls-remote` and write the head SHA into the log. The new builder starts from that SHA and may not open a second PR | `skills/orchestrate/SKILL.md` step 5 (Unstick) | `gh`, `git ls-remote`, `stop_session` | Zero tokens beyond one log line. Prevents duplicate PRs and double work like CLK-17 |
| 2 | **Verdict lint.** A script checks every `REVIEW`/`QA`/`PLAN` log line: SHA is 40-hex and equals the PR head (or release SHA), the evidence path exists, and the status is one of PASS/FAIL/INCONCLUSIVE/CHANGES/APPROVED. Builder final message adds `NOT-CHECKED:` listing what it could not prove | new `bin/ai-log-lint` (modelled on `bin/ai-classes`); `agents/builder.md` closing line; orchestrate step 2 | `ai-classes` pattern, bash | Zero model tokens. Rejects an approval with no evidence before a merge, so fewer wasted QA runs |

Not proposed: SAFE records, fencing tokens, quorum rules.
