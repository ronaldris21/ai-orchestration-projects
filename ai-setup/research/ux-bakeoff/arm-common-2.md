# CLK-242 round 2: instructions common to every arm

You are one arm of a controlled UX bake-off. Five builders implement the **same frozen brief**, each with a different design approach. In round 1 each redesigned the calendar. Now each continues on its own branch with Projects, Team and Reports. Fairness matters more than speed.

## Read first
- Team rules: ~/ai-adoption-learning/ai-setup/rules/TEAM.md. AI_SETUP_ROOT=~/ai-adoption-learning/ai-setup.
- On `origin/x/CLK-242-ux-bench`, under projects/hourglass: **docs/design/ux-bench/brief-2.md (implement all of it)**, the last section of docs/design/ux-bench/kpis.md, docs/design/direction.md, docs/design/catalog-and-team.md, and CLAUDE.md.
- Your own round 1 calendar, in src/components/calendar on your branch.

## Branch, slot, PR
- Your branch `x/CLK-242-<arm>` and its draft PR exist. Lease a slot: `$AI_SETUP_ROOT/bin/ai-slot x/CLK-242-<arm> builder-clk242-<arm>`, with a 600000 ms timeout. If it says "file exists", run it again: it takes another slot. If it still fails after 4 tries, stop and tell me. No private worktrees. Never copy, read or name settings files.
- **First, merge `origin/x/CLK-242-ux-bench`** (it holds dev). It conflicts in calendar files. Keep your calendar's design and dev's new behavior (for example the running entry opens for editing, and formats come from `useFormat`). `tests/e2e/calendar*.spec.ts` must pass after it. Commit the merge on its own and push.
- The capture tool is being extended for the new pages while you build. When you're ready to capture, merge `origin/x/CLK-242-ux-bench` again. It has the new scenes once `tests/e2e/ux-bench/pages.ts` exists; if it isn't there yet, use your own screenshots until it is.
- Change only what the brief covers, plus shared pieces it needs. Don't touch the shell or the tracker.
- Commit and push at every milestone (merge, projects, team, reports, captures), so an interruption loses nothing.
- Checks: `pnpm typecheck`, `pnpm lint`, `pnpm quality`, `pnpm test:unit`, `pnpm build`, the specs `calendar projects team clients tags narrow-viewport reports reports-charts reports-detailed reports-export reports-filters reports-states reports-weekly`, integration tests of any server file you change, then `pnpm ux-bench --label <arm>-r2`. Commit `docs/ux-bench/<arm>-r2/`. **No full `pnpm pipeline ci`, no `pnpm test:visual`.**
- The machine is shared and has 16 GB of memory: one heavy command at a time. If a command exits 75 (busy), wait and try again. Never raise a limit, a timeout or a retry count to get green, and never weaken an assertion.
- Update your existing PR's body: keep round 1's text, and add a section "Round 2: Projects, Team, Reports" with the approach and exactly how you used it, screenshots and videos from the capture report, brief items done and not done, each changed test step with its item number, new dependencies with license, and any help you got. Write the body in ~/ai-adoption-learning/ai-setup/research/ux-bakeoff/pr/<arm>-r2.md. No attribution lines. The PR stays a draft; never merge it.
- Budget: one session, about 3 h. If you run out, ship what works and list what's missing.

## Fairness
- Don't look at other arms' branches, PRs or captures, at the bake-off's results, or at anything else in ai-setup/research/ux-bakeoff.
- Use only the approach your arm names, on top of normal good engineering. Install nothing else.
- Synthetic data only.

## Final reply (6 lines or fewer)
Head SHA; checks run and their result; which of the 22 brief items are not done; the measured positions of item 15; anything you needed help with. Return the slot when everything is pushed.
