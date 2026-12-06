# Autonomous multi-agent build: plan

Status: v0.1 (2026-12-05). Research is done (`research/`), the plugin is built (see `README.md`), and the project is not picked yet.

## Goal

Run a live product from **tonight (2026-12-05, production within ~5 hours)** through Thursday 2026-12-10 (first token reset), built almost entirely by
cooperating Claude agents. The user only steps in at gates: picking the project, accounts and payments, and
approving merges if they want to. Along the way, produce `ai-setup/`, a reusable, exportable setup that improves after
every session.

## Roles

| Role | Does |
|---|---|
| **Orchestrator** (main chat) | Dispatches every role, merges verified PRs, unsticks agents, sends needs-human alerts |
| **PM** | Turns complaints and your requests into issues. When the ready backlog drops below 2× builders, writes more from the roadmap, so work never stops |
| **Builders (3)** | One issue each, in its own worktree, ending in a PR with evidence |
| **Reviewer** | Reviews every PR it didn't write |
| **QA** | Runs the app against the acceptance criteria and the reference screenshots |
| **Clients (6 personas)** | Use the deployed app as newcomer, power user, admin, breaker, security tester, or requester. They file complaints into a local inbox (`.ai-setup/complaints/`) that the PM triages |
| **Learner** | Daily retro turns repeated friction into PRs against the project or ai-setup |

## Communication: GitHub is the bus

- **Tickets** = GitHub Issues. Labels are the state machine:
  `ready` → `in-progress` → `in-review` → `changes-requested` ⇄ `in-review` → `verified` → merged.
- **`needs-human`** label + phone push notification when a step is yours. The orchestrator moves on to other tickets.
- Real-time nudges between sessions via session messaging. Durable state always lives in GitHub, so any agent can
  crash or restart and pick up from the issue and PR history.
- New feature from you in chat → orchestrator writes the issue (acceptance criteria + reference screenshot) → next free builder.

## Default stack (cheap, free-tier first)

Next.js + TypeScript, Postgres (Neon or Supabase free tier), Drizzle ORM, Tailwind + shadcn/ui, Vitest, Playwright,
deployed on Vercel Hobby (free) with a preview deploy per PR.

## Human gates (Claude does not do these alone)

- **Creating accounts** (Vercel, Neon, etc.): Claude asks first for each one. You type passwords, verification codes
  and OAuth consent yourself.
- **Payments**: Claude never enters card details. It prepares the checkout and notifies you. Aim: $0 via free tiers.
- **AI features in the product** need an Anthropic API key, which is billed separately from your Claude
  subscription. You create the key and put it in the env vars yourself.
- **One-time setup on this Mac**: install and authenticate the GitHub CLI (`gh`), and create the GitHub repo.

## Clone guardrail

Clone the *functionality and layout* of the reference product, under our own name, logo and copy. Don't copy
their assets, text or trademarks. This keeps the repo safe to make public and show in interviews.

## Schedule (revised 2026-12-05 22:00: production tonight)

| When | Focus |
|---|---|
| 22:00 | Kickoff done: 3 Postgres envs live. CLK-1 scaffold builder + PM backlog mapping start in parallel |
| ~23:15 | CLK-1 review + QA → merge. CLK-2 (deploy pipeline) and CLK-3 (auth) start in parallel |
| ~00:30 | **First production deploy** (shell + auth), customers seeded. Client agents start using production |
| 00:30 → 02:45 | M1 core loop (timer, entries, projects, clients, tags, summary report) with 3 builders. A deploy after each verified batch |
| then → Thu 12-10 | M2/M3 continuously. PM refills the backlog, clients complain, daily retro. Jira replaces local tickets once access exists |

## Decisions from research

- **Base: pstack + ravn-core, side by side.** ravn-core is a credited, rewritten derivative of pstack (28 of 40 skills).
  pstack adds the orchestration layer: `poteto-mode` router, autopilot playbooks, arena, swarm, interrogate. ravn-core adds
  auto-triggering principles, `review-and-simplify`, `web-qa`, `learn-from-sessions`. Details in `research/pstack.md`.
- **Packaging: a plugin + its own marketplace** (`.claude-plugin/marketplace.json`), so any repo installs it with two
  commands. Repo-specific rules stay in each project's `CLAUDE.md`. A plugin-root CLAUDE.md is not loaded, so team rules
  live in `rules/TEAM.md` and the SessionStart hook injects them.
- **Sessions over agent teams.** Agent teams are experimental and can't resume. Builders, reviewers and QA run as
  separate desktop sessions (watchable), or headless through `bin/ai-dispatch`. GitHub holds all durable state.
- **Caveat:** pstack's arena and interrogate lose cross-vendor diversity in Claude Code (their Gemini seats fall back to Claude).

Layout and usage: see `README.md`.
