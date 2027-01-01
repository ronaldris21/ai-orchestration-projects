---
paths: ["tests/**", "**/*.test.*", "**/*.spec.*"]
---
<!-- Yours: where your tests live, in paths:, and what runs them. -->
# Tests
- A failing test changes only when the acceptance criterion changed. Quote the criterion in the PR. Reviewers run `ai-test-edits`, and a weakened test blocks the merge (`test-weakened`).
- Every bug fix ships with a test that fails on the old code, and the PR names that test.
- Tests take lock names that are unique per run (`deploy-test-<runid>`), never `deploy`, `cd` or another real name.
- Time assertions use the server's start time or an injected clock, never a wall-clock sleep. Several CI runs share this machine, and sleeps flake under load.
- End-to-end tests log in with seed or fixture users. Credentials come from the fixture files, never typed literals or `.env*` reads.
- A new user flow gets an end-to-end test in the same PR.
- A screen that lists data has ui-check scenes with its awkward rows (`ai-setup/templates/ui-check/README.md`). A UI ticket's `## Scenes` are added to them before the screen changes.
