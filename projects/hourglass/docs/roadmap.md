# Hourglass roadmap

Kept by the PM. Features and their priorities live in [`feature-map.md`](feature-map.md). Tickets live in `.ai-setup/tickets/`. The clock started 2026-12-05 22:00. Target: production live with the M1 core loop by about 02:30, then continuous deploys.

## Milestones

| | Goal | Done when | Tickets |
|---|---|---|---|
| **M0** scaffold | App, three environments, deploy pipeline, auth and workspaces | a user signs up on production (:3200) and lands in their own workspace | CLK-1, CLK-2, CLK-3 |
| **M1** core loop | Timer and manual entries grouped by day, projects, clients, tags, a basic summary report, customers seeded in production | a persona logs into production, tracks time with a project and tags, fixes an entry, and sees the summary add up to the second | CLK-4 – CLK-19 (16) |
| **M2** breadth | Calendar, detailed and weekly reports, filters, CSV export, own and team timesheets, billable rates and amounts | the Brightline owner exports a weekly CSV with amounts per client, and the Kestrel admin reviews and corrects a member's week | CLK-20 – CLK-30 (11) |
| **M3** polish + Level 3 | P2 rows of the feature map plus the bets below, driven by client complaints | each bet's success signal is measured and logged | written later from complaints and P2 rows |

## Dependency graph (M1)

```
CLK-1 ── CLK-6 time lib (needs only CLK-1)
CLK-3 auth ─┬─ CLK-4 time-entries core ─┬─ CLK-7 timer bar ─┬─ CLK-10 manual mode
            │                           └─ CLK-8 day list ──┴─ CLK-9 entry actions
            ├─ CLK-5 clients + projects ── CLK-11 projects page
            ├─ CLK-12 tags
            └─ CLK-19 user prefs (also CLK-6)
CLK-4 + CLK-5 + CLK-12 ── CLK-13 entries↔projects/tags (schema + server)
CLK-13 + CLK-7 + CLK-8 ── CLK-14 project & tag pickers (UI)
CLK-13 ── CLK-15 summary report ── CLK-16 charts + tag grouping
CLK-13 ── CLK-17 dev seed ── CLK-18 customer seed (+ CLK-2 pipeline)
```

**Critical path (M1):** CLK-3 → **CLK-4** → **CLK-13** → CLK-17 → CLK-18 (production has its three customers and the persona logins). The UI loop runs alongside: CLK-4 → CLK-7 + CLK-8 → CLK-14. The report runs alongside too: CLK-13 → CLK-15 → CLK-16. CLK-4 is the one ticket everything waits on. Give it the strongest builder and review it first.

## Parallel plan for 3 builders

| Wave | Builder A (tracker UI) | Builder B (catalog + reports) | Builder C (foundations + data) |
|---|---|---|---|
| 0, while CLK-3 builds | — | — | **CLK-6** time lib (needs only CLK-1) |
| 1, as soon as CLK-3 is merged | **CLK-4** time-entries core | **CLK-5** clients + projects | **CLK-12** tags |
| 2 | CLK-7 timer bar | CLK-13 entries↔projects/tags | CLK-8 day list |
| 3 | CLK-9 entry actions | CLK-11 projects page | CLK-17 dev seed |
| 4 | CLK-14 pickers | CLK-15 summary report | CLK-18 customer seed |
| 5 | CLK-10 manual mode | CLK-16 charts + tags | CLK-19 user prefs |
| 6 (M2) | CLK-26 calendar | CLK-20 report filters | CLK-28 own timesheet |

Each builder stays in one area of files: A in `src/app/(app)/tracker/` and `src/components/tracker/`, B in projects, clients, `src/server/reports.ts` and `src/app/(app)/reports/`, C in `src/lib/time/`, tags and `src/db/seed/`. The known overlaps are small. CLK-9 and CLK-14 both touch the entry row, and CLK-10 and CLK-14 both touch the timer bar, so the waves keep each pair apart. If CLK-6 hasn't merged by wave 1, C does it before CLK-12.

## Rules that keep parallel branches mergeable

1. **Schema per domain.** Each ticket puts its tables in its own file `src/db/schema/<domain>.ts` and adds one export line to `src/db/schema/index.ts`. Nobody rewrites another domain's file.
2. **Migrations conflict on `drizzle/meta`.** Never merge a conflict by hand in `drizzle/meta/*` or in a migration that hasn't been deployed. Rebase on `main`, delete your branch's generated migration and its snapshot, then run `pnpm db:generate` again. The orchestrator merges schema tickets one at a time.
3. **Expand only.** Every M1 and M2 migration adds tables or nullable or defaulted columns. Nothing drops or renames. A contract step would be its own later ticket.
4. **Server modules own access.** Each domain has one `src/server/<domain>.ts` that takes `{user, workspace, role}` from `src/server/context.ts`. Each ticket that touches data includes an integration test proving that another workspace's IDs are rejected (IDOR).
5. **Testing bar for every ticket:** unit tests for pure logic, integration tests against a throwaway DB for every server function (including permissions and IDOR), and one Playwright e2e test per user-visible flow. `pnpm pipeline ci` is green before `in-review`.

## Scrum cadence

The user decided we run the MVP in Scrum sprints on Jira (site ronaldris.atlassian.net, project **CLOCK** "clocky", board 1 "SCRUM board"). Every local ticket carries its key (`jira: CLOCK-N`). Bookkeeping goes through the Atlassian MCP (`mcp__bc0d8aab-…`, never the `mcp__32a301a1-…` connector, which reaches another company's site), driven by a Haiku subagent or a compact loop. `ai-setup/bin/jira` works too once `.env.jira` exists.

Status mapping (local → Jira transition id): `in-progress` and `changes-requested` → In Progress (21) · `in-review` (code review) → In Review (31) · `testing` (QA) and `verified` → Testing (2) · `done` → Done (41). The Testing status was added 2026-12-05 23:10 (TEAM.md a4b6c26).

Decision (2026-12-05 23:15, PM): customer workspaces are **look-only** for agents. Write steps in the client test plans run in twin sandboxes (Studio Twin, Freelance Twin, Accounting Twin), seeded by CLK-18. `pnpm hg` (CLK-34) enforces it. Why: production data belongs to the customers, and agents' writes would distort their history and reports.

- **Length:** 5 hours for now, at least 2 sprints a day. The PM may change it once velocity is known.
- **Capacity:** about `maxBuilders` × hours ÷ 1.5 = 3 × 5 ÷ 1.5 ≈ **10 tickets per sprint**, including review and QA time.
- **Scope rule:** a `sev: 1` may enter mid-sprint. Everything else waits for the next sprint unless the goal is already met. Later sprints are releases: new features plus accepted `sev: 1`/`sev: 2` complaints.
- **Token budget:** the usage limits reset Thu 2026-12-10 and Fri 2026-12-11. Each sprint review notes the rough burn. If burn runs hot, cut scope and parallelism (fewer builders, smaller M2) before the budget runs out, not after.
- **Each sprint is logged below** with its goal, scope, outcome (shipped, not shipped, why) and a burn note.

### Sprint plan (draft)

| Sprint | Goal | Scope | Stretch |
|---|---|---|---|
| **S1** 22:19–03:19 CST (Jira sprint 1, active) | Production live: platform, deploy pipeline, auth, customer seed, first slice of the timer core loop | CLK-1, 2, 3, 6, 4, 5, 12, 13, 7, 17, 18 | CLK-8 |
| **S2** ~04:00–09:00 CST | Core loop complete in production: track, fix and categorize time, and see the summary add up | CLK-8, CLK-9, CLK-14, CLK-11, CLK-15, CLK-10, CLK-16, CLK-19 + S1 carry-over + accepted sev 1/2 complaints | CLK-20 |
| S3 | M2 part 1: filters, detailed and weekly reports, calendar, own timesheet | CLK-20, CLK-21, CLK-22, CLK-26, CLK-28, CLK-23 + accepted complaints | CLK-27 |
| S4+ | M2 breadth (detailed and weekly reports, export, rates, team timesheet), then M3 from complaints | — | — |

### Sprint 2 draft (start ~04:00 CST, 5h)
Assumes S1 lands its core scope (CLK-1 through CLK-13 plus CLK-7, with CLK-17 and CLK-18 deployed). If CLK-17 or CLK-18 slip, they carry over first.
- **Goal:** "A customer can track, fix and categorize a day of work in production and see a summary that adds up to the second."
- **Scope, by wave** (maxBuilders is now 5, so up to 5 parallel):
  - Wave 0 (first): CLK-44 account-menu a11y (small; coordinate with CLK-31).
  - Wave 1: CLK-8 day list (if it wasn't S1 stretch), CLK-14 pickers, CLK-11 projects page, CLK-15 summary report, CLK-19 user preferences.
  - Wave 2: CLK-9 entry actions (after CLK-8, and kept apart from CLK-14), CLK-10 manual mode (after CLK-14), CLK-16 charts and tag grouping (after CLK-15).
- **Complaint budget:** up to 3 slots for accepted `sev: 1`/`sev: 2` complaints from the S1 client test plans ([`client-test-plans.md`](client-test-plans.md)). Any `sev: 1` enters immediately. **Filled at 00:10:** CLK-46 (timer stop then reload shows stale state), CLK-47 (the login limiter locks users out) and CLK-49 (unbounded-input check, early in the sprint). Backlog, `sev: 3`: CLK-48 (invite token hash, sign-up enumeration), CLK-50 (URL state lost on slow navigation), CLK-44 (account-menu a11y).
- **Capacity assumption:** 5 builders × about 4h ÷ 1.5 ≈ 13 ticket slots, against 8 tickets + 3 complaint slots + carry-over.
- **Stretch:** CLK-20 report filters (the start of M2).
- **Exit check:** each persona's S1 test-plan flows plus "edit an entry, then see the summary change" pass on :3200.

### Sprint log
- **S1** "Sprint 1: Production live": started 2026-12-05 22:19 CST, ends 03:19 CST. Jira sprint id 1 on board 1, state active, 11 issues: CLOCK-3, 4, 5, 8, 6, 7, 14, 15, 9, 19, 20 (= CLK-1, 2, 3, 6, 4, 5, 12, 13, 7, 17, 18).
  - Goal: production live with the platform, deploy pipeline, auth, customer seed and the first slice of the timer core loop.
  - Scope: 11 tickets. The capacity rule says 10, and CLK-1 was already in progress at the start, so I took one extra.
    - Order: CLK-1 (in progress) → CLK-2 and CLK-3 → CLK-6 (can run now) → CLK-4, CLK-5, CLK-12 → CLK-13 and CLK-7 → CLK-17 → CLK-18.
    - Stretch: CLK-8 (stays in the backlog until a builder is free).
  - Capacity assumption: 3 builders × about 4 usable hours after CLK-3, at about 1.2h per ticket including review and QA.
  - Burn note: the PM has spent most of its tokens on the clone-map and reference capture so far. Jira bookkeeping goes to Haiku. If burn runs hot, drop CLK-7 from S1 before touching the seed path.
  - Scope change (22:32): CLK-11 projects page (CLOCK-13) was added to S1 because the orchestrator had free builder slots (maxBuilders 5). CLK-17 started early on its pure generator, as its ticket allows.
  - Scope change (22:37): stretch CLK-8 day list (CLOCK-10) was pulled into S1, starting alongside CLK-7 (CLOCK-9), once CLK-4 went to review.
  - Scope change (22:48): owner request, night mode, added as CLK-31 (CLOCK-34, priority 1). It stacks on CLK-1 and only touches theme tokens, the root layout and one line of the shell.
  - Triage (22:51): 3 complaints. Accepted: owner feature request (night mode → CLK-31) and QA bug sev 2 (the CI orphan sweep drops live preview DBs → CLK-32 / CLOCK-35, ready in the backlog, can be folded into CLK-1's rework). Rejected: QA migration-0002 clash, which works as intended under merge rule 2 (QA previews come from main plus one branch). Top priorities: get CLK-1, 3 and 4 through rework, then CLK-31, then CLK-32.
  - Scope change (22:53): the orchestrator started CLK-32 (CLOCK-35, the sweep bug), so it joined S1.
  - Scope change and triage (23:00): 4 complaints, all accepted. Owner requests from the talk analysis (`ai-setup/research/talk-all-code-is-slop/ANALYSIS.md`): D1 → CLK-33 verify-hourglass skill + feature map and CLK-34 `pnpm hg` driver CLI; D2 → CLK-35 data-access boundary lint; D3 → CLK-36 migration journal check, which turns merge rule 2 into a CI check and supersedes the 0002-clash rejection. All four are priority 1 and in S1. builder-clk1 bug sev 3 → CLK-37 Clients filter race (backlog, fold into CLK-5). Next-week items go in the backlog: CLK-38 (D4 timer TLA+), CLK-39 (D5 comment ratchet), CLK-40 (N2 pipeline model), CLK-41 (N8 property tests). N3, N4, N5, N7, N9 and N10 are ai-setup/orchestrate changes owned by the orchestrator, so they aren't Hourglass tickets. Risk: S1 now holds 20 issues against ~17h capacity, with all 4 foundation tickets having been through rework. Merge order after CLK-1: CLK-36, then CLK-35, then the schema tickets.
  - Decision (23:05, user via orchestrator): **merge first.** No new builder ticket starts while unmerged tickets (in-review + changes-requested + verified) number `maxBuilders` (5) or more. The rule is in `ai-setup/skills/orchestrate/SKILL.md` (7993d23). S1 scope is frozen. The S1 goal for the review is restated as **"foundation merged and on production from main"**, not a feature count.
  - Merge order: (1) CLK-1, then CLK-35 and CLK-36; (2) CLK-6 and CLK-2; (3) CLK-3; (4) CLK-5 (with the CLK-37 fix folded in), CLK-4 and CLK-12; (5) CLK-11, CLK-7 and CLK-8; (6) CLK-31, CLK-33, CLK-34 and CLK-17. Then the orchestrator deploys main. New tickets stack on `main` unless they import code from an unmerged branch.
  - Code flow (23:20, user via orchestrator; TEAM.md → Code flow, 67d1315): ticket PR → `dev` (code review) → `testing` (QA plus one regression pass) → `main` (production). Status meanings: `in-review` = PR open into dev · `testing` = merged into dev, waiting for release QA · `verified` = QA and regression passed on the testing env · `done` = merged to main and deployed. `dev` and `testing` were cut from main at f877c42 (CLK-1 and CLK-35 done). CLK-6 is squash-merged into dev.
  - **S1 release plan** (budget about 45 min, starting by **02:30** at the latest so it ends before the 03:19 review). It ships whatever has merged into `dev` by 02:30, in the merge order above.
    1. **02:30 · cut the release** (orchestrator, 5 min): merge `dev` → `testing`, and note the SHA. The ticket set is everything at `testing` status. Anything not on dev by then waits for S2.
    2. **02:35 · deploy testing** (5 min): `pnpm run pipeline deploy --env testing` against :3100 (build, migrate the testing DB, swap `app-test`, smoke test).
    3. **02:40 · QA + regression** (QA, 20 min): each released ticket's acceptance criteria on :3100, then the full [`regression.md`](regression.md) list, logged in `.ai-setup/regression.tsv`. Passing tickets go to `verified`. A failing row blocks the release: fix it on `dev` and re-release, or drop the ticket from the release by reverting it on `testing`.
    4. **03:00 · promote** (orchestrator, 5 min): merge `testing` → `main` once every released ticket is `verified`.
    5. **03:05 · deploy production** (10 min): `pnpm run pipeline deploy --env production` from main (rehearsal on a copy of production, backup, migrate, swap `app-prod`, smoke :3200). Released tickets go to `done`. If the deploy fails, it rolls back automatically, and the sprint review reports it.
    6. **03:19 · sprint review** (PM): close Jira sprint 1. The outcome is judged against "foundation merged and on production from main", with done / carried over / rework rounds per ticket. Then S2 starts from the draft.
  - Relabel (23:18, orchestrator): the old-flow `verified` tickets go back to `in-review` until they reach `dev` (CLK-4, 8, 11, 12). CLK-6 is on `dev` (`testing`), and CLK-3 is approved and moving to `dev` (`testing`). CLK-1 and CLK-35 are `done` (on main). Jira matches.
  - Decision (23:18, orchestrator): the CLK-34 `pnpm hg` guard matches the **words** of customer names and fails closed, so look-alikes such as "Nomad Dev 2" are blocked. Twins are exempt by exact name. This supersedes the exact-name note above.
  - Triage (23:20): the CLK-7 builder reported that the full e2e suite nearly hits the sign-up limit (20/h from 127.0.0.1). → CLK-42 (CLOCK-45, High, `ci-blocker`): a shared e2e session fixture plus a limiter profile for throwaway previews only, which the app refuses to boot with on testing or production. Backlog, `ready`. Sprint 1 is frozen, so pulling it in as a CI blocker is the orchestrator's call; it should land right after CLK-3.
  - Decision (23:25, orchestrator): CLK-42 stays out of S1 and goes first in S2 (Wave 0). About 12 tickets are unmerged against a limit of 5, so no new builder tickets start. CI is green because CLK-7 already signs up once per worker. If `pnpm pipeline ci` goes red on the sign-up limit before 02:30, CLK-42 comes in as a sev-1 CI blocker. Progress: CLK-3 is on `dev` at 80162c0. PRs #2, #5, #7, #8, #14 and #16 now target `dev`.
  - Triage and scope change (23:31): CLK-33's real `hg` runs found 2 CLK-3 UI bugs on `dev`. → CLK-43 (CLOCK-46, sev 2, the role dropdown shows the old role after a change, so an admin could re-save the wrong role) **joins S1 as a release blocker**. It must be on `dev` before the 02:30 cut, and regression row B7 checks it. → CLK-44 (CLOCK-47, sev 3, the account menu trigger isn't a button) goes to the backlog for S2.
  - Scope change (23:34, orchestrator): **CLK-42 (CLOCK-45) is pulled into S1 as a release blocker** and assigned to builder-clk1, target 01:15. `dev`'s e2e now makes 17+ sign-ups per run against the 20/h limit, so a second CI run or the release QA within the hour would fail. It leaves the S2 Wave 0 draft. On `dev`: CLK-1, 35, 6, 3, 4, 5 (+37), 8, 12, 7 (d0316f9), 31 (c89397c). In review: CLK-43 (#17), CLK-36 (#15), CLK-34 (#16), CLK-2 (#6, release critical path). CLK-11 is being updated onto `dev`.
  - Scope change (23:40, user via orchestrator): **CLK-45 (CLOCK-48) continuous deploy** joins S1, assigned to builder-cd. Each environment tracks its branch: `dev` → :3000, `testing` → :3100, `main` → :3200. A push redeploys automatically and keeps every CLK-2 gate. Development can land first; testing and production depend on CLK-2. Found at the time: :3100 serves 14577a0 (a CLK-2 branch build), :3200 serves 4e06f2d (the old scaffold), and :3000 is down. Once CD lands, the release plan's manual deploy steps (02:35, 03:05) become "merge, then watch CD deploy it".
  - **Release S1-R1 cut early (23:57, orchestrator):** `dev` → `testing` via PR #19, with `origin/testing` at 1f6d149. All release blockers (CLK-2, CLK-42, CLK-43) are in. The set is the 14 tickets at `testing`: CLK-2, 3, 4, 5, 6, 7, 8, 11, 12, 31, 36, 37, 42, 43. CLK-1 and CLK-35 were already on main. A release agent deploys to :3100 (`pnpm run pipeline deploy --env testing`), then runs per-ticket QA and the full regression.md, logged in `.ai-setup/regression.tsv`, with the report in `.ai-setup/runs/release-s1r1/report.md`. On pass, the orchestrator merges `testing` → `main` and deploys production. Jira stays in Testing until each ticket is `verified`. Not in the release: CLK-33 and CLK-34 (changes requested), plus CLK-17, CLK-32 and CLK-45 (in progress).
  - **S1-R1 testing deploy failed (23:59)** at the smoke step on 1f6d149. `tests/smoke/deploy.spec.ts` expects a signed-out `/` to show "Time tracker", but since CLK-3 that page redirects to `/login`. CLK-2 → `changes-requested` (round 6): a fix PR into `dev`, then a re-release from `testing`. Found along the way: `app-test` keeps serving the failed build because testing has no swap-back (prod has one), and `pnpm pipeline deploy --env testing` is rejected by pnpm's runner, so use `pnpm run pipeline deploy --env testing`. Production is untouched.
  - Pre-release QA (00:05, dev @ 120e333): **no release blockers.** 27 PASS, 0 FAIL, 2 n/a, and all 12 tickets meet their main criteria (`.ai-setup/runs/prerelease/report.md`). Triage (00:10), all for S2: CLK-46 (sev 2, raised from 3 because it breaks a CLK-7 criterion), CLK-47 (sev 2, merged with the CLK-3 victim-lockout follow-up), CLK-48 (sev 3, the other CLK-3 security follow-ups), CLK-49 (sev 2, owner: encode `unbounded-input`), CLK-50 (sev 3, reviewer complaint, with QA observation C2 attached as a possible same cause; watch, no ticket). The deploy-smoke complaint was rejected as a duplicate of CLK-2 round 6. The inbox is empty.
  - Update (00:15, orchestrator): the CLK-2 round-6 fix is split. **PR A** (smoke suite, testing swap-back, runner docs) unblocks S1-R1. **PR B** (a test-owned CI container and a detached-HEAD gate) follows at about 01:20. The **development env is live**: :3000 serves the `dev` tip from `app-dev`, built by CLK-45 (PR #20, in review after CI is green). Command rule: `pnpm pipeline <name>` takes no arguments, and anything with flags is `pnpm run pipeline …`.
  - Release QA on S1-R1 (06:30 UTC run, testing @ 1f6d149): **12 tickets verified**: CLK-4, 5, 6, 7, 8, 11, 12, 31, 36, 37, 42, 43. **CLK-3 → changes-requested** on regression row A4 only (sev 3): at 375 px the owner's /team page is 472 px wide and pans into a blank strip, because a screen-reader-only element escapes the table scroller. All the auth, roles and IDOR rows passed. CLK-2 is waiting on its PR A. CLK-3 can't be dropped from the release (everything depends on it), so the fix rides with the re-cut that CLK-2 PR A already needs.
  - Plan (00:35, orchestrator): builder-clk1 fixes A4 on `dev` by 01:00, with a 375 px scrollWidth assertion on /team and the other main pages. **Re-cut S1-R2** `dev` → `testing` once that fix and CLK-2 PR A (#21) merge, by about 01:30. It gets the **full** regression again (about 25 min), because the user asked for one general regression pass before production. Then promote and deploy production before 03:19.
  - **Release S1-R2 cut (01:03, orchestrator):** `dev` → `testing` via PR #24, with `origin/testing` at e4e2a85. Since S1-R1 it adds CLK-2 fix A (PR #21: smoke suite, testing swap-back, runner docs), CLK-2 fix B (PR #23 at 01583aa: test-owned CI container, detached-HEAD gate) and the CLK-3 A4 mobile fix (PR #22). The release agent deploys with `pnpm run pipeline deploy --env testing` (no `--allow-branch`), then runs full QA and the full regression, with the report in `.ai-setup/runs/release-s1r2/report.md`. On pass, the orchestrator promotes `testing` → `main` and deploys production.
  - **CLK-2 smoke scope (01:20, PM):** S1-R2 QA asked whether the signed-in persona smoke check belongs in CLK-2. Decision (a): CLK-2 keeps only the signed-out smoke checks (deployed SHA on `/api/health`, and `/` redirecting to `/login` with its assets loading), and the signed-in check moves to CLK-18, which creates the sandbox personas. QA re-verified CLK-2 from the S1-R2 evidence. The non-blocking findings (detached deploy recorded as "HEAD", and the CI stand-ins sharing the real `deploy` lock) became CLK-51 (CLOCK-54), sev 3, in the S2 backlog.
  - Outcome: to be filled in at sprint review.

- **S3** "Sprint 3: Security and architecture" (Jira id 3): closed 2026-12-09 07:23 UTC, overdue (planned end Dec 7 02:00). Outcome from the local ticket files:
  - Done (14): CLK-34, 59, 60, 61, 62, 70, 71, 77, 78, 79, 80, 81, 82, 84.
  - Testing, in release S4-R1 (PR #120) (4): CLK-47, 68, 69, 90. Not on production yet.
  - Carried: CLK-102 in-progress (to S4); CLK-48, 49, 56, 72, 83, 85 ready and CLK-98, 99, 101 blocked (back to the backlog).
  - Why: the sprint ran 3 days because production deploys waited on the Docker and deploy-lock hardening (CLK-109, 110, 120) and on S4-R1; the goal "S3-R1 to production" shipped, the audit fixes beyond CLK-47/68/90 did not.
- **S4** "Sprint 4: Redesign and core features" (Jira id 4): started 2026-12-09 07:30 UTC, ends Dec 10 07:30 UTC. Holds the Jira tickets already in it (CLK-9, 10, 13, 14, 15, 16, 54, 63, 64, 65) plus the in-flight and testing work.
  - Goal: land in-flight work and release S4-R1 to production, then CLK-9, 54, 89, 132.
  - In progress / review: CLK-14, 15, 18, 102, 131, 140, 144. Testing (S4-R1, PR #120): CLK-13, 17, 47, 63, 68, 69, 90, 92, 109, 110, 112, 120, 125, 128.
  - Next by value: CLK-9 (after CLK-14), CLK-54, CLK-89, CLK-132, plus CLK-150 (riskPaths, tiny). CLK-16, 64, 65 stay in the sprint as stretch: first to leave if it slips.
  - Burn: owner allows the weekly budget to 100% (Dec 9); scope stays at the 5-builder cap.

## Level-3 bets (M3)

| Bet | Why | Success signal |
|---|---|---|
| **AI time categorization**: when an entry has a description but no project, suggest a project and tags from the workspace's own history, using a Claude model through a server-side call. Accept with one click. Each suggestion, acceptance or rejection is logged to `ai_suggestions` with the model and the reasoning. Decisions about prompts and thresholds go in `docs/decisions/`. | Freelancers forget to pick projects, and agency reports get "(No project)" rows | at least 60% of suggestions accepted on persona usage; the share of "(No project)" time in Brightline's weekly report drops |
| **Natural-language entry**: typing "2h design review for Acme yesterday" creates a parsed entry, with a preview before saving | fixes forgotten entries faster than the form | median time to add a forgotten entry under 10s in e2e timing |

## Log

### 2026-12-05
- PM ran clone-map for Clockify: wrote `feature-map.md` (50 rows: 20 P0, 16 P1, 14 P2) and this roadmap.
- Tickets created: 27. M1: 16 (CLK-4 – CLK-19). M2: 11 (CLK-20 – CLK-30). No complaints in the inbox yet (0 accepted, 0 rejected).
- Reference set: 15 screens captured from Clockify into `docs/reference/`. Every UI ticket now has a Reference section and a PR checklist (Jira key, acceptance criteria with evidence, reference vs Hourglass screenshots).
- Top 3 to start: **CLK-4** (critical path), **CLK-5** and **CLK-12**, the moment CLK-3 merges. **CLK-6** can start now, since it needs only CLK-1.

### 2026-12-06 (S2 planning)
- Complaints triaged: 2 owner feature requests accepted, 0 rejected. CLK-52 (destructive-migration check, sev 2, priority 1, risk: migrations; Jira CLOCK-55) and CLK-53 (rename `projects/clockify` → `projects/hourglass`, priority 1, `depends_on` CLK-45, CLK-34, CLK-33, CLK-17; Jira CLOCK-56).
- New fields `depends_on` / `touches` set on every `ready` ticket. Overlaps to keep apart: `scripts/pipeline.ts` (CLK-52, CLK-51, CLK-18), `timer-bar.tsx` (CLK-10, CLK-14, CLK-46), `src/server` (CLK-47, CLK-49). CLK-53 touches everything: nothing else dispatches during its freeze.
- Sprint 2 (Jira id 2, future, not started: S1 is still active) order: CLK-46, 47, 49, 52, 53, 13, 17, 18, then sev-3s CLK-48, 50, 51. CLK-44 and the M2 backlog wait.
- Top 3: CLK-46 / CLK-47 / CLK-49 (sev 2), then the migration check, then the rename freeze.

### 2026-12-06 (first freelancer pass on production 30d2dd7)
- 6 complaints triaged: 5 accepted into existing tickets (+1: CLK-9, 10, 14, 15, 26, 30) or new CLK-54 (sev 3, Jira CLOCK-57), 1 praise logged on CLK-46. Two were filed sev 1 (no pickers, no entry edit/delete): not release escapes. CLK-4 says "No project or tag columns here", CLK-7 "leave a slot", CLK-8 "project slot (empty until CLK-14)" and "row actions are CLK-9".
- Added to Sprint 2 by value: CLK-9, CLK-10 (priority raised to 1), CLK-14, CLK-15, CLK-54. Order after the sev-2s: CLK-13, then CLK-9 and CLK-10 (not together with CLK-14), CLK-14, CLK-15. The sprint is now over capacity for 5 h: if it slips, CLK-18, CLK-48, CLK-50 and CLK-51 go first.

### 2026-12-06 (owner process tickets, risk field)
**Outcomes.** Live in production: main 30d2dd7 (deployed, +4 migrations, smoke passed), carrying 14 tickets now `done`: CLK-2, 3, 4, 5, 6, 7, 8, 11, 12, 31, 36, 37, 42, 43. Client complaints resolved by it: none yet. The first freelancer pass raised 5 gaps, all in tickets queued in Sprint 2 (CLK-14 pickers, CLK-9 entry actions, CLK-10 manual mode, CLK-15 reports, CLK-54 placeholders).
**Planned.** 3 owner complaints accepted: CLK-55 (CI record per SHA + quality ratchet, Jira CLOCK-58), CLK-56 (production watch, CLOCK-59), CLK-57 (encode stale-base, CLOCK-60), all sev 2, priority 1, placed in Sprint 2 after CLK-46/47/49 and the migration check.
**Risk.** `risk: high` by `bin/ai-risk` on CLK-13, 18, 24, 48, 51, 52, 55 and 56 (drizzle, schema, auth or `scripts/pipeline.ts` in `touches`): plan approved before code. CLK-55, 56, 51, 52 and 18 all touch `scripts/pipeline.ts`: run one at a time.
**Next.** Top 3: CLK-46/47/49, CLK-52 (migration check), then CLK-13 → CLK-14.

### 2026-12-06 (Sprint 2 re-plan: validate the new flow)
**Sprint 2 goal: validate the new flow.** 2 h sprint, ends 14:10 UTC, one release at ~13:30 UTC (dev → testing → QA + regression → main → production). The owner accepts the short scope: the point is to exercise the new rules, not to ship features.
**Outcomes so far.** Live in production: main 30d2dd7 (14 tickets done). Client complaints resolved: none yet; the freelancer's gaps (pickers, entry edit/delete, manual mode, reports) wait in the Sprint 3 backlog.
**Scope, one ticket per rule under test.**
- CLK-46 stale timer (sev 2): plain parallel ticket, Sonnet.
- CLK-52 destructive-migration check: `risk: high`, so `## Plan` → Opus plan review → code.
- CLK-55 CI record per SHA (parent, `risk: high`) and CLK-58 quality ratchet (follow-up, `depends_on: [CLK-55]`, `risk: high` because it adds one stage line to `scripts/pipeline.ts`): stacked PR on the parent's branch.
- In flight: CLK-45 and CLK-53 (testing), CLK-34 (changes-requested, round 5).
**Moved to the Sprint 3 backlog:** CLK-9, 10, 13, 14, 15, 17, 18, 32, 33, 47, 48, 49, 50, 51, 54, 56, 57. Sev-2 CLK-47 and CLK-49 lead Sprint 3, then CLK-13 → CLK-14.

### 2026-12-06 (owner roadmap decisions: Sprints 3 and 4, Sprint 2 scope unchanged)
**Outcomes.** Live in production: main 30d2dd7 (14 tickets). Client complaints resolved: none yet; their gaps are in Sprint 4.
**Sprint 3: security, redesign and architecture audit** (Jira sprint 3, future).
1. CLK-59 dependency review chore, first ticket, run before any other builder (TEAM.md "Sprint start: dependency review"); QA then validates and every uncovered flow becomes a test ticket.
2. CLK-60 security audit: OWASP top 10 over server actions and auth, tenant isolation (`workspace_id`), secrets handling, rate limits, headers/CSP, invite tokens. CLK-47 (login limiter) and CLK-48 (invite hashing, sign-up enumeration) are folded in as its first fixes, with CLK-49 (unbounded input).
3. CLK-61 architecture audit: scalability, maintainability, data model and indexes, observability. Output: findings plus follow-up tickets.
4. UI/UX redesign track: CLK-62 research (reference products and design systems, a written direction with tokens, typography, spacing and states; the owner approves it), then one ticket per screen group, each with before/after screenshots: CLK-63 shell and tracker, CLK-64 Clients/Projects/Tags/Team, CLK-65 auth and profile.
5. Standing rule: every flow QA finds without automated coverage becomes a test ticket.
**Sprint 4: new features, by value** (Jira sprint 4, future): CLK-13 → CLK-14 (project and tag pickers), CLK-9 (entry edit/delete), CLK-10 (manual mode), CLK-15 → CLK-16 (summary report and charts), CLK-54 (placeholder copy). Sprint 4 tracker tickets start after CLK-63 lands, so they build on the redesigned screens.
**Still in the backlog, unscheduled:** CLK-17, 18 (seeds), 32, 33, 56 (production watch), 57 (stale-base), M2 tickets.

### 2026-12-06 (architecture audit findings, coverage-first decision)
**Outcomes.** Live in production: main 30d2dd7 (14 tickets). Client complaints resolved: none yet. 12 complaints triaged into CLK-67..82 (all mirrored to Jira CLOCK-70..85); 2 human-required asks filed (Docker VM memory, off-host backup target).
**Sprint 3 order (coverage first, then upgrades' consumers).**
1. CLK-59 dependency upgrades (PR #36 plan).
2. Coverage before any redesign or upgrade: CLK-79 (e2e settings/profile/welcome) and CLK-80 (e2e invite/calendar/reports) in parallel, CLK-81 (Playwright screenshot baseline per screen group); CLK-78 (hg settle awaits write, stacked on CLK-34).
3. CLK-68 memory limits (sev 1, protects db-prod).
4. CLK-82 Tailwind upgrade (after 79, 80, 81; closes if CLK-59 finds no major), then CLK-62 research, then CLK-63/64/65 redesign.
5. CLK-60 security (CLK-47, 48, 49).
6. CLK-69 reports index (before CLK-15).
7. CLK-70 lock/statement timeouts and CLK-71 error logging, then CLK-56 production watch.
8. CLK-72 scheduled backups, CLK-77 timer e2e flake.
**Backlog (sev 3, from the audit):** CLK-73 server module conventions, CLK-74 user FK indexes (owner decision: account-deletion policy; PM recommends anonymise and keep entries), CLK-75 timer polling load, CLK-76 time column types enforced.
**Overlaps:** `scripts/pipeline.ts` (CLK-51, 52, 55, 56, 58, 66, 18) one at a time; `timer-bar.tsx` (CLK-10, 14, 46, 75, 63).
**Sprint 4 unchanged:** CLK-13, 14, 9, 10, 15, 16, 54.

### 2026-12-06 17:40 UTC (owner decisions: Sprint 2 closed, Sprints 3–8 scheduled)
Jira: Sprint 2 closed (CLK-34 carried into Sprint 3, now released in S3-R1). Sprint 3 active. Sprints are now 24 h, sized to the weekly token budget (~9.6 %/day until the Dec 11 reset).
| Sprint | Window (UTC) | Goal |
|---|---|---|
| S3 Security and architecture | Dec 6 14:10 → Dec 7 02:00 | S3-R1 to prod; CLK-47, 68, 83, 85, 90 |
| S4 Redesign and core features | Dec 7 02:00 → Dec 8 02:00 | CLK-63/64/65 redesign, then CLK-13→14, 9, 15→16, 54 |
| S5 SaaS landing page and M2 reports | Dec 8 02:00 → Dec 9 02:00 | **Owner:** a public landing page is the default page for signed-out visitors (hero, features, pricing, sign-up CTA, own brand); then filters, detailed and weekly reports, own timesheet |
| S6 M2 breadth | Dec 9 02:00 → Dec 10 02:00 | calendar, CSV export, rates and amounts, team timesheet |
| S7 Hardening and final release | Dec 10 02:00 → Dec 11 02:00 (**deadline Thu Dec 10**) | complaints, CLK-98 attended run with the owner, backups, final release, Level-3 report |
| S8 Template refactor | after the Dec 11 12:00 reset | **Owner:** make hourglass's reusable parts (auth and workspaces, pipeline, migrations, CI, logging, limiter, UI shell) modules a new `projects/<name>` can start from; ADR first, not urgent |
Design guidance from now on (owner, for S8): keep platform code (pipeline, migrations, auth and workspaces, logging, limiter) free of time-tracking concepts, so it can be lifted out later.

### 2026-12-06 18:20 UTC (PM pass: 13 complaints triaged)
Outcomes: nothing new reached production in this pass (triage and tickets only). Complaints in: 13 (architect 6, orchestrator 4, qa 3).
- Accepted 11 (ticket or merge), rejected 2 (both ai-setup changes, handed to the orchestrator as notes).
  - New tickets (Jira): CLK-103 (CLOCK-106), CLK-104 (107), CLK-105 (108), CLK-106 (109), CLK-107 (110), CLK-108 (111), CLK-109 (112), CLK-110 (113), CLK-111 (114), CLK-112 (115), CLK-113 (116), CLK-114 (117), CLK-115 (118).
  - Merged: NUL byte 500 into CLK-49 (new AC); db-test connection exhaustion into CLK-92 and CLK-111; docker boundary into CLK-101.
  - By type: security 4 (sev 2: 1, sev 3: 3), bug/ops sev 2: 2, ops/chore sev 3: 4, product sev 3: 1, process: 2 rejected.
- Milestones: S3 gets CLK-107 (edge-aware pipeline, sev 2), CLK-109 (deploy no-op, sev 2), CLK-110 (lock check, sev 2) and CLK-112 (enforcer). S4 gets CLK-108. S7 hardening gets CLK-103, 104, 105, 106, 111, 113, 114, 115. CLK-83 now depends on CLK-107.
- CLK-68 AC2/AC3 reworded in place (db-prod's part is CLK-98).
- Decision: future-dated entries and entries over 24 h stay allowed (Clockify allows both).
- Overlap: CLK-107, 109, 110 all touch `scripts/pipeline.ts`: one at a time, with the rest of the pipeline chain.
- Top 3 for the next pass: (1) CLK-109 then CLK-110 (deploy safety), (2) CLK-107 before CLK-83, (3) keep S4 order CLK-63 then 64/65, CLK-13 then 14, 9, 15 then 16, 54.

### 2026-12-09 (PM pass: sprint 3 closed, sprint 4 started, 4 complaints triaged)
Outcomes: nothing new on production in this pass (triage and bookkeeping). Complaints resolved for clients: none.
- Complaints: 4 in (reviewer 4: security sev 3 x3, process sev 3 x1), 4 accepted, 0 rejected.
- Tickets (Jira): CLK-147 (CLOCK-151, ai-guard GH_REPO prefix), CLK-148 (152, more prefix forms, depends on 147), CLK-149 (153, ai-risk trailing slash), CLK-150 (154, riskPaths migration tooling, S4), CLK-151 (155, login vs password-change race, risk high, depends on CLK-89). ai-setup ones (147, 148, 149) are product-agnostic, base `main`.
- Top 3 next: (1) land S4-R1 (PR #120) on testing then production, (2) CLK-14 then CLK-9, (3) CLK-139 server-side ready gate, then CLK-147/148 as speed-bump fixes.
