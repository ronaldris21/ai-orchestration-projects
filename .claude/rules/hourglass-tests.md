---
paths: ["projects/hourglass/tests/**", "projects/hourglass/**/*.test.ts", "projects/hourglass/**/*.spec.ts"]
---
# Tests (Hourglass)
- A failing test changes only when the acceptance criterion changed. Quote the criterion in the PR. Reviewers run `ai-test-edits`, and a weakened test blocks the merge (`test-weakened`).
- Every bug fix ships with a test that fails on the old code, and the PR names that test.
- Tests take lock names that are unique per run (`deploy-test-<runid>`), never `deploy`, `cd` or another real name. `tests/unit/no-real-deploy-lock.test.ts` checks this (CLK-66).
- Time assertions use the server's start time or an injected clock, never a wall-clock sleep. Several CI runs share this machine, and sleeps flake under load.
- e2e logs in with seed or fixture users. Credentials come from the fixture files, never typed literals or `.env*` reads.
- A new user flow gets an e2e spec in the same PR.
- A screen that lists data has ui-check scenes with its awkward rows (`tests/e2e/ui-check/scenes.ts`, CLK-311), or an exemption with a reason there. Change a ui-check helper in `ai-setup/templates/ui-check/` first, then copy it over.
- Deploy code (`swapApp`, `runningImage`, `swapBack`, `applyLiveMemory`) runs in unit tests only on a stand-in compose target (`standIn()` in `tests/unit/fixtures/bad-targets.ts`) under the recording `docker` stub (`tests/unit/fixtures/docker-stub-cli.ts`, installed by `tests/unit/helpers/docker-stub.ts`). Integration tests run it against real docker only on a standalone `app-ci-*` target, or (CLK-181, `tests/integration/deploy-port-squat.test.ts`, which needs compose's two-family `ports`) a compose stand-in with its own file outside the project and an `hgci-<8 hex>` project. No test names `APP[...]` or `REAL_COMPOSE` except `scripts/lib/deploy/compose-target.test.ts` (argv only) and the refused-target table in `bad-targets.ts`; `tests/unit/no-real-app-swap.test.ts` checks this (CLK-120).
- A test that starts from an existing `hourglass:<sha12>` image picks it from HEAD's own history (`tests/integration/helpers/previous-image.ts`): every worktree shares the Docker cache, so another branch's image may need migrations yours doesn't have (CLK-204, CLK-235).
