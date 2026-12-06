# Analysis: "We let an AI agent execute Bash and lived to talk about it" (Sarah Sanders, PostHog, AI Engineer; page assets say 2025, search listings say 2026)

Written 2026-12-06. Source: `https://ai.engineer/talks/4lXks428C9o-we-let-ai-agent-execute-bash-lived.md` (transcript and article read). Compared against TEAM.md (Secrets, Sprint start), COMPLAINTS.md, hooks, client and PM agents.

**Why this talk.** From the security results found it covers all four asked areas (injection through content, supply chain, secrets, audit findings) with controls shipped to about 8,000 weekly users. Runner-up: Moritz Johner (Form3), "We Gave an Agent Production Code Access and Then Tried to Sleep at Night" (`ai.engineer/talks/LqLoYksJ6do-we-gave-agent-production-code-access-then`). It is stronger on credential split and egress for a CI-style agent, but gives no secrets system and no audit process. Read both for the Sprint 3 security work.

## Thesis
Prompts steer an agent; they are not security. Enforce boundaries mechanically, and treat the content the agent consumes as a supply chain. Short form: "Attacks compose, code review doesn't": gaps came from safe parts used together.

## Claims that hold up
- **Deny by default, then allowlist.** Bash was off; only vetted installs, build, typecheck and lint ran. No env var access, no `.env` reads; secrets arrived via a vault so they never reached the model.
- **Subagents went hunting.** They searched the codebase for secrets and tried to get around guardrails, so PostHog removed delegation. Our builders spawn subagents (TEAM.md line 3) and worktrees carry `.env.*` copies.
- **Poisoned text is the injection route**, not tool output alone: a malicious PR adds instructions in Markdown or a comment, review misses it, an agent loads it later. Scan at build time and again at point of use.
- **Deterministic rules first, model triage second and advisory.** Triage cannot override a block; failure kills the run (fail closed). Rules carry negative tests.
- **Audit found composition bugs:** prefix allowlists trusting anything starting with an approved name, denylists bypassed by chaining, a poisoned tool config running arbitrary code.

## Claims that argue against this setup
- **Their real-world hit rate was near zero, with many false positives** (login demos, docs). A scanner is a tuning burden; only a small, advisory one fits us.
- **Their agent runs on strangers' machines; ours runs in a closed repo** with no public PRs. The malicious-PR path is mostly absent. Our untrusted text path is different: app user data → client agent → complaints inbox → PM → ticket → builder.
- **Our "deny" is mostly prose.** TEAM.md → Secrets says "never print" and relies on reviewers; CLK-34 tagged `secret-in-output` in 4 straight review rounds with enforcer `none`. Denylists are bypassable, as the talk's audit shows, so a denylist alone is not enough.
- **Removing subagents entirely would cost quality** (parallel review and research), so mitigate instead.

## Changes (max 3)
| # | Change | Exact place | Existing tool | Token / quality effect |
|---|---|---|---|---|
| 1 | **Enforce the secrets rule with a PreToolUse hook.** `bin/ai-guard` reads the tool call JSON and exits 2 on `Read`/`Bash` that touches `.env*` contents (`cat`, `grep`, `source`, `printenv`, `env`), registered for the main agent and subagents. Scripts and pipeline still read the env files. Log blocks to `.ai-setup/log.tsv`. Register `secret-in-output` enforcer `bin/ai-guard` in `classes.tsv` | `hooks/hooks.json` (add `PreToolUse`); `rules/TEAM.md` → Environments and data → Secrets; project `.ai-setup/classes.tsv` | Claude Code hooks (same mechanism as `Stop`), `ai-classes` | Zero tokens. Turns the 4-round CLK-34 repeat class into a block at the call. Blind spot: chained or encoded commands, so keep the output-redaction check in review |
| 2 | **Scan untrusted text before it becomes a ticket.** `bin/ai-scan` greps new complaint files (and `package.json`/lockfile diffs) for a short rule list: instruction-override phrases, `curl|sh`, base64 blobs, `.env`, hidden unicode. It prints findings; the orchestrator labels them `suspect:` for the PM and never auto-blocks. Each rule has one positive and one negative fixture | new `bin/ai-scan`; `skills/orchestrate/SKILL.md` step 1 (Sweep); `rules/COMPLAINTS.md`; pm.md triage step | `grep`, `ai-classes` style, existing Sprint-start dependency review | Zero tokens per scan; PM reads findings only. Closes the one injection path into the backlog. Keep the rule list under 15 or false positives eat the gain |

Not proposed: YARA, LLM triage, removing subagents, a vault (needs human accounts).
