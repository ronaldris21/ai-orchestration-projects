---
name: retro
description: "Daily learning loop. Mine the team's sessions, PR review rounds and QA failures for repeated friction, then land fixes in the project or in ai-setup itself."
disable-model-invocation: true
---

Run at the end of each work day, or after any run that needed 3 or more review rounds or a stuck-agent rescue.

1. **Gather**: today's `.ai-setup/log.tsv`; today's ticket logs (review rounds, QA failures, reassignments); complaints triaged and rejected; `git log --since=midnight`; and today's sessions for this repo (use `ravn-core:learn-from-sessions`).
2. **Find patterns**: list every problem that happened twice or more, such as the same review finding, the same QA failure, the same tool error, or the same question asked of the user. Count the occurrences and link each one.
3. **Fix at the highest level that works**, in this order: code or architecture → types → lint rule → test → hook or script → skill or agent instruction → `CLAUDE.md` line. A rule in prose is the last resort.
4. **Route each fix**:
   - Specific to this project → an owner complaint for the PM, or a direct fix if it's tooling.
   - Reusable across projects → a commit to `ai-setup/` that edits the skill, agent, hook or template, plus a dated entry in its `LEARNINGS.md` (problem, evidence, change, how we'll know it worked).
5. **Prune**: delete any instruction in `CLAUDE.md` or ai-setup that today's sessions show had no effect, or that contradicts what agents actually needed.

Done when every pattern from step 2 has a linked fix, a complaint, or a one-line reason it's not worth fixing. Final message: patterns found, fixes opened, and lines pruned.
