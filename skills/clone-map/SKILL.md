---
name: clone-map
description: Map a reference product into a feature map, reference screenshots, and a milestone-ordered backlog of GitHub issues for a functional clone under our own brand.
disable-model-invocation: true
---

Input: a reference product (name + URL) and the clone's own name. Output: `docs/feature-map.md`, `docs/reference/*.png`, and issues labeled `status:ready`.

The clone copies **functionality, information architecture and layout patterns**. Branding stays ours: name, logo, copy, illustrations and color palette. Never commit the reference product's logos, icons, illustrations or marketing text.

1. **Survey**: browse the reference product's public pages, docs, help center and changelog (and the app itself, if the user gave you a logged-in browser). List every screen and every user action. Done when each top-level nav item has an entry.
2. **Capture**: save a screenshot of each core screen to `docs/reference/<area>-<screen>.png` for QA's visual comparison. These stay in the repo as internal references and must not ship in the app bundle.
3. **Feature map**: write `docs/feature-map.md` as a table: area, screen, feature, user action, priority (`P0` = needed for a credible demo, `P1` = expected, `P2` = nice to have), and reference screenshot.
4. **Milestones**: M0 scaffold (auth, layout shell, DB, CI, deploy), M1 the P0 core loop end to end, M2 the P1 breadth, M3 polish and the AI or Level 3 features. Create them with `gh api repos/{owner}/{repo}/milestones -f title=...`.
5. **Issues**: one issue per feature-map row (or a tight group of rows), in the orchestrator's intake format, each with its milestone and reference screenshot links. Size each one to a single PR a builder can finish in under 2 hours. Done when every P0 and P1 row is linked from an issue.

Final message: the issue count per milestone and the critical path through M1.
