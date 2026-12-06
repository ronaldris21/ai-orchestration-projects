# FYI (non-blocking): UI redesign direction proposed, orchestrator approves

**What:** The designer proposed Hourglass's UI/UX direction (CLK-62, Jira CLOCK-65): `projects/hourglass/docs/design/direction.md`, research in `research.md`, before screenshots in `projects/hourglass/docs/design/before/`.

**Why:** The owner said they have no design preference and that the team decides, so the orchestrator approves the direction, not the owner. This note is for visibility only. **It is not a gate**: CLK-63, CLK-64 and CLK-65 start when the orchestrator approves, with no owner action.

**Steps (optional):** skim the three bullets below, or the PR for CLK-62. Reply only if something should change.
- Keep the teal brand; tint all neutrals toward it in both themes; one accent.
- Split borders into decorative dividers (`--border`, subtle) and control borders (`--input`, 3:1), and fix dark-mode elevation (cards lighter than the page).
- System font at 14px with tabular numbers, 8px radius, 44px rows, solid 2px focus ring, every state specified.

**How we'll know it's done:** the orchestrator records the approval in the CLK-62 ticket log. If the owner objects, the designer revises `direction.md` before the redesign tickets merge.
