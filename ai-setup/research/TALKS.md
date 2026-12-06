# Talks: links and learnings

The source index is https://ai.engineer/talks; add `.md` to any talk URL to get its transcript. Each analyzed talk gets a folder here with an `ANALYSIS.md`. The changes it led to are listed in that file's status line and in `LEARNINGS.md`.

| Talk | Status | Notes |
|---|---|---|
| [All code is slop except mine](https://ai.engineer/talks/O_zcc6Xl12g-all-code-is-slop-except-mine) | watched, analyzed | [analysis](talk-all-code-is-slop/ANALYSIS.md): encode repeats as checks, prose last |
| [12 rules for a software factory that doesn't ship slop](https://ai.engineer/talks/-NFMsM2y0Vk-12-rules-software-factory-that-doesnt-ship) (Dex Horthy) | watched, analyzed 2026-12-06 | [analysis](talk-12-rules-software-factory/ANALYSIS.md): ai-classes, ai-risk plan gate, CI record, quality ratchet, prod watch |
| [How to ship millions of lines of agent-written code](https://ai.engineer/talks/TvsF67C2F54-ship-millions-lines-agent-written-code) (Jarred Sumner) | watched, analyzed 2026-12-06 | [analysis](talk-ship-millions-lines/ANALYSIS.md): frozen assertions (`ai-test-edits`), result-set diff between releases |
| [Your sub-agents are a distributed system](https://ai.engineer/talks/DxP5aW4VknQ-your-sub-agents-are-distributed-system-treat) (Girish Konda) | watched, analyzed 2026-12-06 | [analysis](talk-subagents-distributed-system/ANALYSIS.md): read back before reassign, verdict lint; most of SAFE is overbuilt for us |
| [Your PR says the tests passed. Prove it.](https://ai.engineer/talks/gbeuC0ud1p4-your-pr-says-tests-passed-prove-it) (Stephen and Cassandra Chin) | watched, analyzed 2026-12-06 | [analysis](talk-pr-prove-it/ANALYSIS.md): generate PR Evidence from the CI record, check claims at review |
| [Build the workshop before the software factory](https://ai.engineer/talks/JNexz3Tbiu8-build-workshop-before-software-factory) (Armin Ronacher) | backlog | ranked lower by the scout |
| [We let an AI agent execute Bash and lived to talk about it](https://ai.engineer/talks/4lXks428C9o-we-let-ai-agent-execute-bash-lived) (Sarah Sanders, PostHog) | watched, analyzed 2026-12-06 (security) | [analysis](talk-security-posthog-wizard/ANALYSIS.md): `ai-guard` PreToolUse hook for secrets, `ai-scan` on complaints. Runner-up not analyzed: [We Gave an Agent Production Code Access](https://ai.engineer/talks/LqLoYksJ6do-we-gave-agent-production-code-access-then) (Moritz Johner, Form3: credential split, egress) |
| [The Multi-Agent Architecture That Actually Ships](https://ai.engineer/talks/ow1we5PzK-o-production-multi-agent-architecture) (Luke Alvoeiro, Factory) | watched, analyzed 2026-12-06 (roles) | [analysis](talk-multi-agent-roles-factory/ANALYSIS.md): `ai-overlap` dispatch hold, architect commits red tests for high-risk |
