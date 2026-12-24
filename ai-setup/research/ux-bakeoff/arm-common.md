# CLK-242 arm instructions (common to every arm)

You are one arm of a controlled UX bake-off. Several builders implement the **same frozen brief**, each with a different design approach. Fairness matters more than speed.

## Read first
- Team rules: <repo>/ai-setup/rules/TEAM.md. AI_SETUP_ROOT=<repo>/ai-setup.
- Ticket: projects/hourglass/.ai-setup/tickets/CLK-242-ux-tooling-bakeoff.md, in the main checkout at <repo>. Read its selector contract and KPI v1.1 note.
- On the branch: docs/design/ux-bench/brief.md (**the brief: implement all of it**), kpis.md (how you'll be judged), audit-2026-12-24.md (the current problems), docs/design/direction.md (the product's design direction), and PR #203's body for harness usage.

## Branch, slot, PR
- Branch `x/CLK-242-<arm>` cut from `origin/x/CLK-242-ux-bench`. Lease a slot: `$AI_SETUP_ROOT/bin/ai-slot x/CLK-242-<arm> builder-clk242-<arm> origin/x/CLK-242-ux-bench`. If the pool is full, wait. No private worktrees, no copies of environment files, never read dotenv files.
- Work only in `src/app/(app)/calendar`, `src/components/calendar`, the calendar's server code if a query must change, and calendar tests. Don't touch the shell, tracker or reports. Also fix the `label-content-name-mismatch` axe rule on entry blocks and day-header links (it's in your scope); the shell account-menu instance is not.
- Keep existing calendar e2e tests passing, adjusted only where the brief changes the behavior. Never delete an assertion to get green.
- Checks: `pnpm typecheck`, `pnpm lint`, `pnpm test:unit`, `pnpm build`, then `pnpm ux-bench --label <arm>`. Commit `docs/ux-bench/<arm>/`. Run only `tests/e2e/calendar.spec.ts` from the e2e suite. **Do not run full `pnpm pipeline ci` or `pnpm test:visual`.** Visual baselines get updated only for the winner. The machine is load-limited.
- Draft PR with **base `x/CLK-242-ux-bench`** (so the diff shows only your arm), label `experiment`, title `CLK-242 [<arm>] <approach>`. Write the body in <repo>/ai-setup/research/ux-bakeoff/pr/<arm>.md (untracked; make the folder if it is missing):
  - the approach and exactly how you used it;
  - the ux-bench report.md (screens, GIFs, mp4 links) and metrics against v0-baseline;
  - which brief items are done and which are not;
  - new dependencies, with license;
  - wall time;
  - each human or orchestrator intervention.
  No attribution lines. Never run `gh pr ready` or merge.
- Budget: about 3 h wall time. If you run out, ship what you have and list what's missing.

## Rules for fairness
- Don't look at other arms' branches or PRs (`x/CLK-242-*` other than ux-bench).
- Use only the approach your arm names on top of normal good engineering. Don't install other design skills or tools.
- Synthetic data only.

## Final reply (5 lines or fewer)
PR number, head SHA, gate results (axe new serious/critical, small targets, F1–F5, block fidelity, CLS, picker ms), utilization %, and what's not done.
