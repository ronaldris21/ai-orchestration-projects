# Analysis: "All code is slop (except mine)" vs. our ai-setup + Hourglass run

Written 2026-12-05, about 23:00 CST, during Sprint 1, by an Opus subagent. Inputs: the talk's markdown page (transcript) and talk page, both linked in `INDEX.md` and `talk.md`; their text is no longer copied into this folder (removed under CLK-261), so the sources are links. pstack 0.15.51 (installed copy: `poteto-mode` with all 22 playbooks and `worker.md`, `no-comments`, Comment Sicko, `create-` and `maintain-verification-skill` with the feature-map example, `create-` and `maintain-formal-verification-skill`, `statechart`, `swarm`, `reflect`, `correct`, `no-prose`, `principle-encode-lessons-in-structure`, `principle-build-the-lever`, `docs/guide/05,06,07,09,10`, `docs/harness/claude-code.md`), all of `ai-setup/`, the repo `CLAUDE.md` and `PLAN.md`, and `projects/clockify/` (CLAUDE.md, config, scripts, docs, tickets, run logs). In-flight branches were read with `git show` only.

## What "this" is, in one paragraph

The goal is the talk's **high-trust loop**. Agents write code, agents check it, and the human stops being the reviewer, because the repo itself rejects the usual mistakes and every change arrives with proof from the running app. On top of that, an outer loop runs: each release starts agents that use the product like customers, find bugs, and fix them. For us, that means the Hourglass team gets to a state where QA and the client personas prove behavior against :3200 with a shared, tested driver, every repeated review finding becomes a lint or test, and the orchestrator can merge with little left to judge. We already have the outer-loop shape (personas, complaints, PM). What we lack is the foundation the talk says must come first.

## Takeaways

1. "This" is the talk's high-trust loop: agents check their own work, and the repo itself rejects the usual mistakes. Prose and human review are the expensive last layers.
2. We built the team before the foundation. At 22:40, `main` holds only docs, ten tickets sit stacked on unmerged work, and three branches claim migration 0002.
3. No Hourglass convention is enforced in code. Workspace isolation and data access through `src/server/` are prose, and the lint config is the Next.js default.
4. QA and the clients write throwaway Playwright scripts every run. There is no shared driver, health check or feature map.
5. Corrections already repeat (the migration clash) and are still written as prose. CLK-4 opens with a 9-line rules comment plus a "backstop" retry, the talk's timer story in small.

---

## 1. What the talk's system is

The talk's thesis is that trust in agents is built by investing in their environment, not by reviewing harder (1:32, "investing in your agents environment"). Its mechanisms, in the order the talk ranks them by cost:

| # | Mechanism | Plain description | Evidence |
|---|---|---|---|
| 1 | **Inverse trust pyramid** | Spend the most effort where it is cheapest and deterministic. In order: codebase design, then static analysis (lint, types, compiler, tests, CI), then verification (runtime, formal), then prose (rules, skills, AGENTS.md), then human review at the expensive tip. | 2:03 to 2:56 |
| 2 | **Code is memory** | The codebase is the largest input an agent sees. A correction belongs in a deterministic check, not in another line of rules, because a check is reproducible. | 3:01 to 3:24, "far more reproducible when it's in code" |
| 3 | **Gardening** | Agents copy whatever looks like the established pattern. One workaround becomes the pattern after a few copies, so delete deprecated code and workarounds before the next agent copies them. | 3:27 to 4:58 |
| 4 | **Ban what needs nuance** | If an API needs judgment to use well, agents misuse it. Dune bans `useEffect` in product code and allows it only inside framework APIs, which removes a review question for good. | 5:26 to 6:08, "categorically eliminated" |
| 5 | **Directory structure as context** | Name directories after the rule and back the name with a dependency analyzer and lint rules that forbid the wrong imports, types included. | 6:10 to 6:54 |
| 6 | **No unsolicited Markdown, almost no comments** | Agents use comments and docs to justify skipping the right fix, or to turn one small correction into a permanent rule. A zero-delay `setTimeout` flicker fix, justified in a comment, spread to 183 timers and caused GC lag. Grok Bot banned about 99% of comments (65,824 down to 1,227). | 6:56 to 8:52 |
| 7 | **Lint messages that point to the root cause** | The guidance lives in the lint diagnostic, which the agent sees exactly when it breaks the rule, and the message names the real fix. | 8:56 to 9:08 |
| 8 | **Every correction becomes a check** | Each time an agent is corrected, add a lint rule or remove the problem by design. The rule count went from 7 to 167 in four months. Eventually agents merge most of their own PRs. | 9:10 to 9:38 |
| 9 | **Review means reading verification artifacts** | Code review shrinks to videos, screenshots, diagrams and formal results. | 9:52 to 9:58 |
| 10 | **Runtime verification skill** | Give the agent a way to run the app and use real debugging tools (Chrome DevTools Protocol). | 10:04 to 10:14 |
| 11 | **Feature map** | A map of features from the user's point of view: what exists, how a user reaches it, what proves it works. | 10:19 to 10:35 |
| 12 | **Custom CLI driver inside the skill** | One tested CLI (`app aria-click`, `app snapshot`, `app screenshot proof.png`) that every agent reuses, so no agent spends tokens working out how to drive the app. | 10:37 to 10:46, "cuts down on token usage and is also testable" |
| 13 | **Formal verification** | TLA+ model checking for multi-device notification flows, and Lean proofs for a virtualization algorithm. They found real bugs, but the talk calls it one more layer, not a silver bullet. | 10:50 to 11:33 |
| 14 | **Property-based UI tests** | Bombadil exercises the UI against expected properties. | 11:35 to 11:48 |
| 15 | **Most tokens go to verification** | Verification takes most daily tokens; agents make old, expensive techniques cheap to write and maintain. | 11:51 to 12:50 |
| 16 | **Statechart for intent** | pstack `statechart` draws the state machine from the user's point of view, checked against screenshots and video. | 12:54 to 13:16 |
| 17 | **Measure quality next to quantity** | 11k PRs in October, a revert rate steady around 0.5%, and performance faster than at launch. | 13:32 to 14:51 |
| 18 | **Foundations before the factory** | Order: lint new occurrences, clean up old ones, make verification strong, and only then automate. | 15:11 to 15:46, "automating that loop just produces more slop" |
| 19 | **Release-triggered outer loop** | Each release starts a project that fuzzes the build like a real user, opens a fix PR per bug, and auto-merges it, safe only because of layers 1 to 16. | 16:07 to 16:52 |

**Taste encoded as skills.** Prose is the thin layer kept for judgment calls (2:48). pstack packages that layer: `poteto-mode` is a router skill (22 playbooks plus 24 one-rule principle skills), `worker.md` pushes the operator's rules into every nested agent, `unslop` and `technical-writing` set the prose bar, and `automate-me` generates your own mode from transcripts. `principle-encode-lessons-in-structure`, `correct` (rule-to-enforcer table) and `no-prose` keep the bias toward structure.

**How pstack keeps agents from writing slop:**
- **The verifier is never the author.** `shipping` and `autopilot-full` only accept a PASS from an agent that did not write the code. Green CI alone never authorizes a merge. A `git patch-id` comparison decides whether an old verdict still covers a rebased head.
- **Verification skills are generated, proven, and maintained.** `create-verification-skill` writes `verify-<app>/` (Launch, Doctor, Drive, Evidence, Cleanup, Helpers, feature map) and runs it end to end once. `maintain-verification-skill` runs one source reader per feature in parallel, then one live pass, and ships at most one PR of corrections.
- **Formal skills record what they cover** (covered files, sync commit) and separate model drift from code bugs.
- **Comments get a separate reviewer.** Comment Sicko deletes everything outside a short keep list and turns constraint comments into types, tests or lints.
- **Overnight runs need a checkable stop condition** (`autonomous-run`), with a `show-me-your-work` decision log.

---

## 2. Gap table

Impact = impact on our autonomous build through Thursday 2026-12-10.

| Talk's mechanism | What we have today | The gap | Impact |
|---|---|---|---|
| Deterministic first, prose last | Retro's fix order puts code first (`ai-setup/skills/retro/SKILL.md`). Most rules are prose: `ai-setup/rules/TEAM.md`, `projects/clockify/CLAUDE.md` Conventions, roadmap rules 1–5 | No Hourglass convention is enforced by code. Lint is stock `eslint-config-next` | **high** |
| Directory structure plus import bans | Prose: "Data access goes through `src/server/`…", ownership table in `docs/schema-contract.md` | No lint stops UI code importing `@/db`. No `server-only`. No test that every customer table has `workspace_id` | **high** |
| Every correction becomes a check | Daily `retro`, `correct`, `ai-setup/LEARNINGS.md` | The migration clash already repeats as prose in three places. No rule-to-enforcer table. Daily retro is too slow for 5-hour sprints | **high** |
| Foundations before the factory | `maxBuilders: 5`, stacking on WIP per user demand | `main` held docs only while ten tickets stacked on unmerged WIP | **high** |
| Runtime verification skill + feature map + CLI driver | `ai-setup/agents/qa.md` falls back to `ravn-core:web-qa`; clients write scratchpad Playwright scripts | Every run re-derives login and selectors. No doctor check of the :3200 build. Feature map lacks "how to reach" and "what proves" | **high** |
| Comment ban and Comment Sicko | `no-comments` is advisory in `builder.md` | CLK-4's `src/server/time-entries.ts` opens with a 9-line rules comment and justifies a "backstop" retry | med |
| Gardening | Retro prunes prose only | No pass removes copied workarounds from code | med |
| Review via artifacts | PR template asks for reference screenshots | No feature-tagged evidence, no video, no evidence folder that survives cleanup | med |
| Formal verification on costly flows | None | The running timer (one per user, start-while-running, optimistic UI, cross-tab) and the throwaway-DB/deploy-lock lifecycle (QA and review found real races) | med |
| Statechart for intent | None | Nobody can see CLK-7's timer states before it merges | med |
| Property-based tests | Breaker persona by hand | None, even for pure `src/lib/time/*` | low |
| Most tokens go to verification | Reviewer, QA, 6 personas | Tokens go to re-deriving how to drive the app; build/verify split unmeasured | med |
| Independent verifier tied to a SHA | Strong in TEAM.md | Every rebase forces a full QA rerun (patch-id would avoid it) | low |
| Release-triggered fuzz → fix PRs | Clients after each deploy, PM triage | Not tied to the feature map; complaints lack feature ID and replayable commands | low |
| Quality metrics | `deploys.tsv`, `log.tsv` | No rollback rate, review rounds, QA fail rate or perf trend | med |
| Taste as skills | pstack mapped per role | TEAM.md keeps growing as always-on prose; `no-prose` once enforcers exist | low |
| Maintaining the verification skill | None | Feature map would rot as 5 builders change the UI | med (next week) |

---

## 3. Adoption plan

Project changes reach builders as tickets (owner complaints → PM). `ai-setup/` changes are commits that take effect at the next dispatch.

### Do tonight while the sprint runs

**T1. Hourglass verification skill + `hg` driver CLI + feature map (ticket D1).** 3–4 h.
- `projects/hourglass/.claude/skills/verify-hourglass/SKILL.md` with Launch (preview, or attach to :3200/:3100), Doctor, Drive, Evidence, Cleanup, Helpers, generated with pstack `create-verification-skill`.
- `features/README.md` plus `auth.md`, `timer.md`, `catalog.md`, `tags.md`, `team-roles.md`, seeded from `docs/client-test-plans.md`.
- `projects/hourglass/scripts/hg.ts` + `pnpm hg`: Playwright wrapper with JSON output; `doctor`, `login <persona>`, `click --role --name`, `fill`, `snapshot --aria`, `screenshot`, `timer start|stop|state`. `doctor` checks the `/api/health` SHA, the port range and that `PERSONA_PASSWORD` is set (name only). Refuses mutating journeys in customer workspaces.
- Update `ai-setup/agents/qa.md` and `client.md` to use it.
- Done when the skill has run once end to end with evidence kept, and `hg` has unit tests for argument parsing and the customer-workspace refusal.

**T2. Enforce the data-access boundary with lint and a test (ticket D2).** 1.5–2 h.
- `no-restricted-imports` for `@/db*` outside `src/server/**`, `src/db/**`, `scripts/**` and tests, with a message naming the fix.
- `import "server-only"` in every `src/server/*.ts`.
- An integration test: every table except better-auth's and `app_meta` has non-null `workspace_id`.
- Each check shown failing on a planted violation; replace the matching CLAUDE.md prose with an enforcement-table row. Land right after CLK-1 merges.

**T3. Turn the migration-clash correction into a check (ticket D3).** 1.5 h.
- `scripts/check-migrations.ts` as the first `pipeline ci` stage: fails when the branch's `drizzle/meta/_journal.json` is not an append-only extension of main's; message names `pnpm db:rebase-migration`.
- The helper deletes only the branch's own migration and snapshot and regenerates; refuses anything already on main.
- Done when it fails on CLK-4 + CLK-5 and passes after the helper.

**T4. ai-setup: "every correction becomes a check" in the loop.** 1 h.
- `orchestrate`: when a REVIEW CHANGES or QA FAIL finding repeats a known class, file an "encode <class>" owner complaint immediately.
- Reviewer and QA tag findings with `class:`.
- A "Rules and their enforcers" table in `ai-setup/templates/CLAUDE.md`; retro keeps it and treats unenforced rules as repeats.

**T5. ai-setup: a WIP limit on the merge frontier.** 0.5 h.
- No new builder while unmerged `in-review` + `verified` tickets ≥ `maxBuilders`; spend that capacity on review, QA and merges. Stack only when a ticket imports the parent's code.
- Conflicts with the user's parallelism request tonight: raise it with the user, don't apply silently.

**T6. Stretch: a timer statechart for CLK-7 review.** 2 h.
- Small TLA+ model of the CLK-4/CLK-7 timer (two tabs, optimistic start, reject and rollback, start-while-running, refetch on focus), rendered with `statechart`, posted on CLK-7's PR. First run installs Java/TLC via mise (network).

### Next week

| # | Change | Files | Done when | Effort |
|---|---|---|---|---|
| N1 | Formal verification skill for the timer (D4) | `projects/hourglass/.claude/skills/verify-timer-model/` | Each invariant shown failing on a broken variant; covered files and sync SHA recorded; bug paths replayed via `hg` | 4–6 h |
| N2 | Model the throwaway-DB and deploy-lock lifecycle in TLA+ | `projects/hourglass/.claude/skills/verify-pipeline-model/` | Reproduces the preview-sweep and lock-takeover races; fixes make it pass | 3–4 h |
| N3 | Daily `maintain-verification-skill`, plus after UI deploys | `orchestrate`, `qa.md` | One outcome per day in `log.tsv` | 1 h + runs |
| N4 | Feature-map-driven client sessions; complaints cite `feature:` and `repro:` | `client.md`, `rules/COMPLAINTS.md` | PM reproduces 80% of bugs by replaying `repro:` | 1–2 h |
| N5 | Release fuzz pass: a `swarm` of one verifier per feature file against :3200 sandboxes after each deploy | `orchestrate` deploy step | One report per deploy; no auto-merge | 2–3 h |
| N6 | Comment ratchet and gardening (D5) | `scripts/check-comments.ts`, `src/server/time-entries.ts`, `reviewer.md` | Comment count only goes down; backstop retry removed or tested | 2 h |
| N7 | Quality metrics next to throughput | `ai-setup/bin/ai-metrics`, `hg perf timer-start` | Daily roadmap line: merges, rollback rate, review rounds, QA fail rate, p50 timer-start | 2–3 h |
| N8 | Property tests for the time library (fast-check) | `src/lib/time/*.property.test.ts` | Runs in `test:unit`; one shown failing on a broken variant | 1.5 h |
| N9 | Make it reusable: `kickoff` generates the verify skill and boundary lint | `skills/kickoff`, `templates/eslint-boundaries.mjs` | A fresh project gets both from kickoff | 2 h |
| N10 | `no-prose` pass once enforcers exist | `TEAM.md`, Hourglass `CLAUDE.md` | TEAM.md shrinks ≥25%; deleted rules appear in the enforcement table | 1–2 h |

---

## 4. Risks and what not to copy

- **Auto-merging fuzz fixes.** The talk's auto-merge rests on months of foundations. Keep reviewer, QA and the orchestrator's merge on every fix until metrics show a low rollback rate.
- **Deleting comments before encoding them.** Encode first, then delete.
- **Lint rules that agents silence.** Each `eslint-disable` needs a reason, expiry and human approval; reviewers block new suppressions.
- **Cursor-only machinery** (cloud agents, Automations, Bugbot, `/loop`, `control-ui`) doesn't exist here; skip with a note. Our replacements: treehouse, `ai-dispatch`, desktop sessions, scheduled wake-ups, `hg`.
- **Lost model diversity.** Panels and cross-vendor judges fall back to Claude; a same-family second opinion is weaker.
- **Copying `worker.md` as is.** Its "add no check, gate or review round" conflicts with our gates. Take its PR format, not its gate language.
- **Driving production.** `verify-hourglass` must split read-only journeys (allowed in customer workspaces) from mutating ones (sandboxes, :3100, previews), enforced by `doctor`.
- **Token budget.** The CLI driver lowers cost per verification. Full verification swarms only at code-ready heads and after deploys.
- **Lean and Bombadil.** Skip Lean; use fast-check for pure code and the breaker persona for UI.
- **Formal models that drift.** Record covered files and sync commit; maintain after merges.
- **Chasing PR counts.** Target verified merges per sprint with a low rollback rate.
- **Unsolicited Markdown.** Tickets, complaints and roadmap are structured coordination; keep them. Watch for one-off rules creeping into CLAUDE.md or TEAM.md (7:13).
- **Stacking on WIP** turned one migration rule into three branches claiming 0002. T5 limits it.

---

## 5. Draft tickets

Placeholders D1–D5; the PM assigns real IDs. Format: `ai-setup/rules/TICKETS.md`.

### D1: verify-hourglass: verification skill, hg driver CLI and feature map
type chore · priority 1 · M1 · source: owner request (ANALYSIS.md T1)

Story: As QA and as a client persona, I want one tested way to drive Hourglass and capture proof, so that verification tokens go to checking behavior, not rediscovering how to log in and click.

- [ ] `projects/hourglass/.claude/skills/verify-hourglass/SKILL.md` with Launch, Doctor, Drive, Evidence, Cleanup, Helpers and real commands.
- [ ] `features/README.md` plus `auth.md`, `timer.md`, `catalog.md`, `tags.md`, `team-roles.md`, each with `Sub-features`, `How to get to it (user POV)`, `Driving it with hg`, `Gotchas`.
- [ ] `pnpm hg doctor` prints JSON (target URL, health version, persona-env status), exits non-zero outside ports 3100, 3200, 3300–3399, never prints secrets.
- [ ] `pnpm hg` supports `login`, `click`, `fill`, `snapshot --aria`, `screenshot`, `timer start|stop|state`, JSON output.
- [ ] Mutating commands refuse Brightline, Nomad and Kestrel workspaces (unit test).
- [ ] Run once end to end against a preview; evidence kept under `docs/pr-shots/verify/`.

Notes: depends on CLK-1 and CLK-3; afterwards the orchestrator updates `qa.md` and `client.md`.

### D2: Enforce the data-access boundary: import lint, server-only, workspace_id schema test
type chore · priority 1 · M1 · source: owner request (ANALYSIS.md T2)

Story: As the team, I want the repo to reject code that reads the database outside `src/server/` or adds a customer table without `workspace_id`, so no builder can introduce a cross-workspace leak by forgetting a convention.

- [ ] `eslint.config.mjs` forbids `@/db` / `@/db/*` outside `src/server/**`, `src/db/**`, `scripts/**`, tests, with the message "Import from @/server/<domain>, which takes the caller from getContext()."
- [ ] Every `src/server/*.ts` starts with `import "server-only"`; a planted client import fails `pnpm build`.
- [ ] An integration test fails for any table (except better-auth's and `app_meta`) lacking non-null `workspace_id`.
- [ ] Each check shown failing on a planted violation, then the plant removed.
- [ ] The matching CLAUDE.md Conventions lines become rows in a "Rules and their enforcers" table.

Notes: land right after CLK-1 merges; fix existing violations, don't suppress them.

### D3: Migration journal check in pipeline ci and a db:rebase-migration helper
type chore · priority 1 · M1 · source: QA complaint 20261205-223455 (migration 0002)

Story: As a builder, I want CI to tell me exactly when and how to regenerate my migration after a rebase, so parallel branches never land a broken drizzle history.

- [ ] `scripts/check-migrations.ts` is the first `pipeline ci` stage; fails when the branch journal isn't an append-only extension of main's, naming `pnpm db:rebase-migration`.
- [ ] The helper deletes only the branch's own migration and snapshot, then regenerates; idempotent; refuses anything on main.
- [ ] Shown failing on CLK-4 merged onto CLK-5 and passing after the helper.
- [ ] Roadmap rule 2 and the schema-contract note become an enforcement-table row.

### D4: Formal model of the running timer (TLA+) with a statechart for review
type chore · priority 2 · M1 · source: owner request (ANALYSIS.md T6, N1)

Story: As a freelancer, I want the "never lose time, never two running" promise checked in every order of events, so multi-tab, retry and optimistic-UI races are caught before customers hit them.

- [ ] `projects/hourglass/.claude/skills/verify-timer-model/` with `Timer.tla`, `Timer.cfg`, a statechart view and a `SKILL.md`.
- [ ] Invariants: at most one running entry per user across workspaces; no zero or negative stored duration; start-while-running ends the old entry at the start instant; tabs converge to server state after refetch; a rejected start leaves no running timer on screen.
- [ ] Each invariant shown failing on a broken variant.
- [ ] Mermaid statechart posted on the CLK-7 PR in user words.
- [ ] Every counterexample replayed against real code and filed or fixed in the model; covered files and sync commit recorded.

### D5: Encode CLK-4's rule comment, then strip comments and add a comment ratchet
type chore · priority 3 · M2 · source: owner request (ANALYSIS.md N6)

Story: As the team, I want rules to live in checks rather than comments, so the next agent can't copy a justified workaround as the house pattern.

- [ ] Each rule in the header of `src/server/time-entries.ts` is enforced (D2 lint, test or type) or listed as unenforceable; then the header is deleted.
- [ ] The "backstop" retry is removed with a test proving concurrent starts never 500, or kept with a test that fails without it.
- [ ] `/no-comments` run over merged `src/`; accepted findings fixed at the root.
- [ ] `scripts/check-comments.ts` in `pipeline ci` fails on new comment lines outside the keep list.
