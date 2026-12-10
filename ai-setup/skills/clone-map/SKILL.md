---
name: clone-map
description: "PM tool: map a reference product into a feature map, reference screenshots, and a milestone-ordered ticket backlog for a functional clone under our own brand."
disable-model-invocation: true
---

Input: a reference product (name + URL) and the clone's own name. Output: `docs/feature-map.md`, `docs/reference/*.png`, and tickets at `status: ready`. The PM runs this skill, since only the PM creates tickets. Each ticket's ID comes from `"${AI_SETUP_ROOT}/bin/ai-next-id" "$AI_SETUP_TICKETS" <slug>`, never "highest + 1".

The clone copies **functionality, information architecture and layout patterns**. Branding stays ours: name, logo, copy, illustrations and color palette. Never commit the reference product's logos, icons, illustrations or marketing text.

1. **Survey**: browse the reference product's public pages, docs, help center and changelog (and the app itself, if the user gave you a logged-in browser). List every screen and every user action. Done when each top-level nav item has an entry.
2. **Capture**: save a screenshot of each core screen to `docs/reference/<area>-<screen>.png` for QA's visual comparison. These stay in the repo as internal references and must not ship in the app bundle.
3. **Feature map**: write `docs/feature-map.md` as a table: area, screen, feature, user action, priority (`P0` = needed for a credible demo, `P1` = expected, `P2` = nice to have), and reference screenshot.
4. **Milestones**: M0 scaffold (auth, layout shell, DB, pipeline, environments), M1 the P0 core loop end to end, M2 the P1 breadth, M3 polish and the AI or Level 3 features. Record them in `docs/roadmap.md`.
5. **Tickets**: one ticket per feature-map row (or a tight group of rows), in [`TICKETS.md`](../../rules/TICKETS.md) format, each with its milestone and reference screenshot links. Size each one to a branch a builder can finish in under 2 hours. Done when every P0 and P1 row is linked from a ticket.

Final message: the ticket count per milestone and the critical path through M1.
