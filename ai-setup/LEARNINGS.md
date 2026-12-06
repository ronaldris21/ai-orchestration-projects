# Learnings

One entry per retro-driven change to ai-setup: date, problem (with evidence links), change, and how we'll know it worked.

## 2026-12-05: v0.2.0
- **Problem:** with a fixed backlog the team would idle, and nobody outside the team tested the app.
- **Change:** added a PM agent (triages complaints, refills the backlog), client agents with 6 personas, a local complaints inbox shared across worktrees, sev/security labels, and continuous production deploys on merge.
- **Signal:** builders are never idle for lack of `status:ready` issues, and at least 1 in 4 merged PRs traces back to a client complaint.

## 2026-12-05: v0.1.0
- **Problem:** no reusable setup. Each project re-invents agent roles and handoffs.
- **Change:** initial plugin layered on pstack (orchestration) and ravn-core (principles, review, QA), with GitHub issues as the bus.
- **Signal:** the first project reaches a merged M0 with no more than one human touch per PR.
