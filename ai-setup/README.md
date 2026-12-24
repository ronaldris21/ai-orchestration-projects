# ai-setup

A reusable Claude Code plugin that runs an autonomous product company on GitHub:
- **The orchestrator** (your chat) dispatches the rest of the team and merges finished work.
- **A PM agent** turns complaints and your requests into issues, and refills the backlog from the roadmap whenever it runs low.
- **Builders** implement issues in their own worktrees.
- **A reviewer and a QA agent** check every PR. Neither checks code it wrote.
- **Client agents** use the deployed app as personas: a newcomer, a power user, an admin, a breaker, a security tester, and a feature requester. They file complaints into a local inbox that the PM reads.
- **A daily retro** improves the setup itself.

It layers on two plugins rather than reinventing them:
- **[pstack](https://github.com/cursor/plugins/tree/main/pstack)** (Lauren Tan): orchestration playbooks
  (`poteto-mode`, autopilot, arena, swarm, interrogate), principles, and the learning loop (`reflect`, `correct`).
- **ravn-core**: auto-triggering principles, `review-and-simplify`, `verifier`, `web-qa`, `learn-from-sessions`,
  `pause-safely`, `session-pickup`.

ai-setup adds the parts neither has: GitHub issues as the shared bus, a label state machine, ticket and clone
mapping, a test gate on Stop, phone notifications when a human is needed, and project templates.

## Install

```bash
# from a local checkout
claude plugin marketplace add /path/to/ai-setup
claude plugin install ai-setup@ai-setup
# or, once pushed to GitHub
claude plugin marketplace add <owner>/ai-setup
claude plugin install ai-setup@ai-setup
```

Then, inside a project repo: `/ai-setup:kickoff`.

## Commands

| Command | Does |
|---|---|
| `/ai-setup:kickoff` | Preflight, copy templates, create labels, install pstack and ravn-core, seed the backlog |
| `/ai-setup:clone-map` | Reference product → feature map, reference screenshots, milestone-ordered issues |
| `/ai-setup:orchestrate` | Run the team loop from this chat |
| `/ai-setup:retro` | Daily learning loop → fixes as PRs, `LEARNINGS.md` entries |

Agents: `ai-setup:pm`, `ai-setup:builder`, `ai-setup:reviewer`, `ai-setup:qa`, `ai-setup:client`. Every agent reads
[`rules/TEAM.md`](rules/TEAM.md) first. Client personas live in [`personas/`](personas/); a project can add its own in
`.ai-setup/personas/`.

## How the pieces talk

```
                 ┌──────────── complaints/inbox (local files) ◀──── clients: newcomer · power-user · admin
 you ──request──▶│                                                            breaker · security · requester
                 ▼                                                                  ▲
                PM ──issues (status:ready)──▶ builder (worktree) ──PR──▶ reviewer ──▶ qa ──PASS──▶ merge ──▶ production
                 ▲          backlog low? PM writes more          ▲  changes-requested │                       │
                 └── roadmap + feature map                        └────────────────────┘                       │
 orchestrator: dispatches every role, merges, unsticks agents, sends needs-human alerts ◀──────────────────────┘
```

The complaints format and folder rules are in [`rules/COMPLAINTS.md`](rules/COMPLAINTS.md).

## Hooks (only active in repos with a `.ai-setup/` folder)

| Hook | Script | Effect |
|---|---|---|
| SessionStart | `bin/ai-session-start` | Injects the TEAM.md path, `AI_SETUP_ROOT`, and the current ticket; warns when the installed plugin is older than the checkout's `ai-setup`; adds the host-load gate (`bin/ai-load-gate`) to the session's `NODE_OPTIONS`: it refuses heavy test runs and `next build` while a full CI runs, and test runs while the host is over its load threshold (`ai-load-gate --wait` waits for both) |
| Stop | `bin/ai-stop-gate` | Runs `stopGate` from `.ai-setup/config.json` when there are changes. Blocks up to 3 times on failure. Skips the run (exit 0, with a message) while `bin/ai-load-gate --check` reports a running CI or the host over its load threshold |
| Notification | `bin/ai-notify` | macOS notification, plus a phone push via [ntfy](https://ntfy.sh) if `ntfyTopic` is set |

## Phone notifications

Install the ntfy app, subscribe to a hard-to-guess topic name, and put that name in `.ai-setup/config.json` as
`ntfyTopic`. Anyone who knows the topic name can read the messages, so ai-notify sends only short status text.

## Layout

```
.claude-plugin/   plugin.json, marketplace.json
agents/           pm, builder, reviewer, qa, client
personas/         default client personas
skills/           kickoff, orchestrate, clone-map, retro
rules/            TEAM.md (every agent reads first), COMPLAINTS.md (inbox format)
hooks/hooks.json  SessionStart, Stop, Notification
bin/              ai-notify, ai-session-start, ai-stop-gate, ai-dispatch, ai-doctor, ai-bootstrap
templates/        CLAUDE.md, settings.json, config.json, CI, PR and issue templates
research/         sources this setup is based on
LEARNINGS.md      what each retro changed and why
```
