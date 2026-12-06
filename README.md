# ai-setup

A reusable Claude Code plugin that runs a small autonomous product team on GitHub. The orchestrator (your chat) turns
requests into issues. Builders implement them in their own worktrees, a reviewer and QA agent who didn't write the
code check every PR, and a daily retro improves the setup itself.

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

Agents: `ai-setup:builder`, `ai-setup:reviewer`, `ai-setup:qa`. Every agent reads [`rules/TEAM.md`](rules/TEAM.md) first.

## How the pieces talk

```
you ──chat──▶ orchestrator ──issue (status:ready)──▶ builder (worktree) ──PR──▶ reviewer ──approve──▶ qa ──PASS──▶ merge
                    ▲                                     │                       │ changes-requested       │ FAIL
                    └──────── needs-human + push ◀────────┴───────────────────────┴─────────────────────────┘
```

## Hooks (only active in repos with a `.ai-setup/` folder)

| Hook | Script | Effect |
|---|---|---|
| SessionStart | `bin/ai-session-start` | Injects the TEAM.md path, `AI_SETUP_ROOT`, and the current ticket |
| Stop | `bin/ai-stop-gate` | Runs `stopGate` from `.ai-setup/config.json` when there are changes. Blocks up to 3 times on failure |
| Notification | `bin/ai-notify` | macOS notification, plus a phone push via [ntfy](https://ntfy.sh) if `ntfyTopic` is set |

## Phone notifications

Install the ntfy app, subscribe to a hard-to-guess topic name, and put that name in `.ai-setup/config.json` as
`ntfyTopic`. Anyone who knows the topic name can read the messages, so ai-notify sends only short status text.

## Layout

```
.claude-plugin/   plugin.json, marketplace.json
agents/           builder, reviewer, qa
skills/           kickoff, orchestrate, clone-map, retro
rules/TEAM.md     rules every agent reads first
hooks/hooks.json  SessionStart, Stop, Notification
bin/              ai-notify, ai-session-start, ai-stop-gate, ai-dispatch, ai-doctor, ai-bootstrap
templates/        CLAUDE.md, settings.json, config.json, CI, PR and issue templates
research/         sources this setup is based on
LEARNINGS.md      what each retro changed and why
```
