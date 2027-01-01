# ai-adoption-learning

This repository has two goals, worked on at the same time:

1. **`ai-setup`**: a Claude Code plugin that runs a small team of agents (orchestrator, PM, architect, builders, reviewer, QA, simulated customers) on any project, from ticket to release.
2. **A SaaS maker**: a base of proven parts (sign-in, teams and roles, email, payments, privacy, landing page, deploy pipeline), so that a new product starts with them and only builds what is its own.

The two feed each other. The team builds a real product, [Hourglass](projects/hourglass/), a time tracker. Parts that every SaaS needs are written there as modules with clear edges, tested under real use, and then lifted into the base.

## Where things are

| Folder | What it is |
|---|---|
| [`ai-setup/`](ai-setup/) | The plugin. Start with its [README](ai-setup/README.md) |
| [`projects/hourglass/`](projects/hourglass/) | The first product, and the source of the base |
| [`human-required/`](human-required/) | What the team is waiting on a person for. Nothing else stops for these |
| [`PLAN.md`](PLAN.md) | The plan of the first experiment |

## The SaaS maker

**What you will do**: start a project, answer a few questions (what the product is, which modules, how people sign in, paid or free), and get an app that already has those parts and passes its checks. The agent first looks at the modules and products that exist, and builds only what is missing.

**Where it stands on 2027-01-01**: not ready to use yet. The modules are being built inside Hourglass, and the template that copies them comes after.

| Module | State |
|---|---|
| Accounts with password, sessions, login limits | Working |
| Teams, roles (owner, admin, member), invites by link | Working |
| App shell, light and dark design, landing page | Working |
| Checks, throwaway databases, backup, rehearsed deploys, rollback | Working, on one machine with Docker |
| Email with a local mailbox for tests | Being built |
| Deleting data for good; privacy and terms pages | Being built |
| Email confirmation | Being built |
| Password reset, full data export, delete account or team | Planned |
| Payments behind an interface (Stripe first) | Being built |
| Sign in with Google or with a link by email | Being planned |
| Choosing modules when a project starts, and the template | Being planned |
| Audit log, admin pages, hosting on the internet | Later |

**Rules every module will follow** (not all are in place yet)

- It is switched on or off per product in one typed place. Email confirmation, for example, is a choice, not a given.
- Links sent by email are long random values, used once, short-lived and stored only as a hash. There are no numeric codes to guess.
- The server decides who you are and what you may do on every request. A role never comes from the browser, and a token is always verified, never only decoded.
- A missing setting is named at start-up. It never fails quietly.
- It knows nothing about the product around it, and a test fails if it does.

## ai-setup

Install it from this repository:

```bash
claude plugin marketplace add ronaldris21/ai-orchestration-projects
claude plugin install ai-setup@ai-setup
```

It runs Hourglass every day. On 2027-01-01 it was tried on an empty project for the first time: the loop from ticket to merge worked, but several steps had to be done by hand. Those gaps are being closed now, so expect rough edges when you start something new.
