# Learnings

One entry per retro-driven change to ai-setup: date, problem (with evidence links), change, and how we'll know it worked.

## 2026-12-05: v0.3–0.4
- **Problem:** GitHub-only assumptions (gh, PR labels) blocked a fully local startup simulation. Descriptions containing `: ` silently broke skill frontmatter (caught by `claude plugin validate`). The Atlassian connector pointed at the wrong site. Desktop sessions can't start in an untrusted repo.
- **Change:** local-first flow (local tickets → Jira via a curl script, local git → PRs when there's a remote), 3 environments with production data rules, human-required folder, Scrum sprints in the PM, PRs with references, Haiku for tracker chores. All frontmatter descriptions quoted. Fallback: when sessions can't start, the orchestrator runs builders as background subagents in worktrees.
- **Signal:** first production deploy on 2026-12-06 with every change traceable ticket → PR → deploy.

## 2026-12-05: v0.2.0
- **Problem:** with a fixed backlog the team would idle, and nobody outside the team tested the app.
- **Change:** added a PM agent (triages complaints, refills the backlog), client agents with 6 personas, a local complaints inbox shared across worktrees, sev/security labels, and continuous production deploys on merge.
- **Signal:** builders are never idle for lack of `status:ready` issues, and at least 1 in 4 merged PRs traces back to a client complaint.

## 2026-12-05: v0.1.0
- **Problem:** no reusable setup. Each project re-invents agent roles and handoffs.
- **Change:** initial plugin layered on pstack (orchestration) and ravn-core (principles, review, QA), with GitHub issues as the bus.
- **Signal:** the first project reaches a merged M0 with no more than one human touch per PR.
- 2026-12-05: an empty `treehouse get` path made a builder rebase in the main checkout. Builders now check the slot path and pin every git command to it with `git -C`.
- 2026-12-05: stacking ten tickets on unmerged WIP meant three migration-0002 collisions and four foundation reworks before anything merged. The user chose "merge first": no new builders while the merge frontier is at or above maxBuilders.
- Keep the `ai-slot` path in a shell variable. Never write it to a shared scratch file; two agents overwrote each other's on 2026-12-05.

## 2026-12-06 · CI tests must never mutate a shared environment
- What happened: CLK-2's `deploy-phases.test.ts` used the shared `app-test` container as its stand-in production. Every builder's `pnpm pipeline ci` swapped the testing environment (:3100) while release QA was running on it. The test passed review because each reviewer ran it alone.
- Rule: a test may write only to resources it creates and names for its own run (throwaway DB, `app-ci-<runid>` container, 33xx port), and it removes them on exit. Long-lived env containers and databases are deploy-pipeline only.
- Encode: a check that fails CI when a test file references `app-test`, `app-prod`, `db-prod` or the testing env's main DB name (ticket for the PM once CLK-2's fix lands).
- Also: smoke tests must change whenever an auth gate changes what a signed-out visitor sees. The S1-R1 smoke assumed signed-out `/` showed the tracker.

## 2026-12-06 · `pnpm pipeline <name>` can silently do nothing
The first production deploy "passed" in 2 s: pnpm 12's built-in pipeline runner printed "No projects are affected since origin/main. Nothing to run." and exited 0. Always invoke project pipelines as `pnpm run pipeline <name>`, and treat a deploy without a health-SHA line as failed. Proposed check: the deploy prints `DEPLOYED <env> <sha>` last, and the orchestrator greps for it.

## 2026-12-06 · `.git/info/exclude` is shared by every worktree
During the folder rename I added `projects/hourglass/` to `.git/info/exclude` so the main checkout would stop listing the moved runtime files. That file lives in the common git dir, so for about an hour every worktree ignored new files under the renamed project, and `git add -A` drops ignored files without a word. No work was lost: the builders' new files were verified on their remote branches. Rule: never use `.git/info/exclude` for paths that exist on any branch. Put ignore rules in the project's tracked `.gitignore`.
- `git -C "$S" ...` with an empty `$S` runs in the current directory: a failed `ai-slot` followed by cleanup detached the main checkout (2026-12-06). Write `git -C "${S:?}"`.
