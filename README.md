# ai-adoption-learning

Experiments in Level 3 AI adoption: an autonomous team of Claude agents (orchestrator, PM, builders, reviewer, QA, simulated customers) builds and runs real products, tracking everything in tickets.

- [`ai-setup/`](ai-setup/): the reusable team plugin. Start with its [README](ai-setup/README.md).
- [`projects/hourglass/`](projects/hourglass/): a time tracker in the style of Clockify (first project).
- [`human-required/`](human-required/): what the team is waiting on you for.
- [`PLAN.md`](PLAN.md): the current plan.

Install the plugin from this repo: `claude plugin marketplace add <path-or-owner/repo>` then `claude plugin install ai-setup@ai-setup`.
