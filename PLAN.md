# Autonomous multi-agent build: plan

Status: v0.1 (2026-12-05). Research is done (`research/`), the plugin is built (see `README.md`), and the project is not picked yet.

## Goal

Ship a real, deployed product by **Thursday 2026-12-10** (first token reset), built almost entirely by
cooperating Claude agents. The user only steps in at gates: picking the project, accounts and payments, and
approving merges if they want to. Along the way, produce `ai-setup/`, a reusable, exportable setup that improves after
every session.

## Roles

| Role | Where it runs | Does |
|---|---|---|
| **Orchestrator** | Main chat (the one you talk to) | Turns your requests into tickets, keeps the backlog ordered, dispatches builders, merges once review and QA pass, notifies you when blocked |
| **Builders (2–3)** | Separate sessions, each in its own git worktree | Take one ticket, implement it with tests, open a PR |
| **Reviewer** | Separate session (plus optionally the Claude GitHub Action) | Reviews every PR (`review-and-simplify`), requests changes or approves |
| **Verifier / QA** | Separate session or subagent | Runs the app, Playwright e2e tests, screenshot comparison against the reference product, `web-qa` bug hunts |
| **Learner** | End of each day | Retro over the day's sessions (`learn-from-sessions`), opens a PR against `ai-setup/` with new rules, skills or hooks |
| **Waiting room** | Its own session | Holds anything that needs you (payment, login, OAuth consent) so the rest never stops |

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

## Schedule

| Day | Focus |
|---|---|
| Sat 12-05 | ai-setup v0, pick project, create repo |
| Sun 12-06 | Scaffold, CI, deploy pipeline. Map the reference product into ~30–50 tickets with screenshots |
| Mon–Wed 12-07 → 12-09 | Parallel build: 3 builders + reviewer + QA, nightly retro |
| Thu 12-10 | Hardening, demo pass, final retro, export ai-setup v1 |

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
