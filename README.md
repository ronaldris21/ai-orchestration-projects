# ai-adoption-learning

Experiments in Level 3 AI adoption: an autonomous team of Claude agents (orchestrator, PM, builders, reviewer, QA, simulated customers) builds and runs real products, tracking everything in tickets.

- [`ai-setup/`](ai-setup/): the reusable team plugin. Start with its [README](ai-setup/README.md).
- [`projects/hourglass/`](projects/hourglass/): a time tracker in the style of Clockify (first project).
- [`human-required/`](human-required/): what the team is waiting on you for.
- [`PLAN.md`](PLAN.md): the current plan.

## Install the plugin

```bash
claude plugin marketplace add ronaldris21/ai-orchestration-projects
claude plugin install ai-setup@ai-setup
```

That installs for your user. [`ai-setup/README.md`](ai-setup/README.md) has what you need first, the project-scope commands, pstack and ravn-core, what the plugin can do on your machine, and how to update and remove it.
