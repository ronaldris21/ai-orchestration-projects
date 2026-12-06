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

1. **Schema per domain.** Each ticket puts its tables in its own file `src/db/schema/<domain>.ts` and adds one export line to the schema entry (`src/db/schema.ts`). Nobody rewrites another domain's file.
2. **Migrations conflict on `drizzle/meta`.** Never merge a conflict by hand in `drizzle/meta/*` or in a migration that hasn't been deployed. Rebase on `main`, delete your branch's generated migration and its snapshot, then run `pnpm db:generate` again. The orchestrator merges schema tickets one at a time.
3. **Expand only.** Every M1 and M2 migration adds tables or nullable or defaulted columns. Nothing drops or renames. A contract step would be its own later ticket.
4. **Server modules own access.** Each domain has one `src/server/<domain>.ts` that takes `{user, workspace, role}` from `src/server/context.ts`. Each ticket that touches data includes an integration test proving that another workspace's IDs are rejected (IDOR).
5. **Testing bar for every ticket:** unit tests for pure logic, integration tests against a throwaway DB for every server function (including permissions and IDOR), and one Playwright e2e test per user-visible flow. `pnpm pipeline ci` is green before `in-review`.

## Scrum cadence

The user decided we run the MVP in Scrum sprints on Jira (site ronaldris.atlassian.net, project `SCRUM`, board 1). Bookkeeping uses `ai-setup/bin/jira` or a Haiku subagent, never long MCP sessions.

- **Length:** 5 hours for now, at least 2 sprints a day. The PM may change it once velocity is known.
- **Capacity:** about `maxBuilders` × hours ÷ 1.5 = 3 × 5 ÷ 1.5 ≈ **10 tickets per sprint**, including review and QA time.
- **Scope rule:** a `sev: 1` may enter mid-sprint. Everything else waits for the next sprint unless the goal is already met. Later sprints are releases: new features plus accepted `sev: 1`/`sev: 2` complaints.
- **Token budget:** the usage limits reset Thu 2026-12-10 and Fri 2026-12-11. Each sprint review notes the rough burn. If burn runs hot, cut scope and parallelism (fewer builders, smaller M2) before the budget runs out, not after.
- **Each sprint is logged below** with its goal, scope, outcome (shipped, not shipped, why) and a burn note.

### Sprint plan (draft)

| Sprint | Goal | Scope | Stretch |
|---|---|---|---|
| **S1** (starts when Jira is reachable) | Production live with the shell, auth and the start of the M1 core loop | CLK-1, CLK-2, CLK-3, CLK-6, CLK-4, CLK-5, CLK-12 | CLK-7, CLK-8, CLK-13 |
| S2 | Core loop usable in production: timer, day list, projects and tags on entries, customers seeded | CLK-7, CLK-8, CLK-13, CLK-9, CLK-11, CLK-17, CLK-14, CLK-15, CLK-18 | CLK-10 |
| S3 | Finish M1 and start M2: charts, preferences, report filters, calendar | CLK-10, CLK-16, CLK-19, CLK-20, CLK-26, CLK-28 + accepted complaints | CLK-21 |
| S4+ | M2 breadth (detailed and weekly reports, export, rates, team timesheet), then M3 from complaints | — | — |

### Sprint log
- **S1**: not started. Waiting for `.env.jira` (human-required ask `20261205-2206-jira-api-token.md`).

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
