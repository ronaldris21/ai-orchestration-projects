# Hourglass verification map

This directory is the maintained source for verifying Hourglass's user-facing behavior. Read this index before you drive the app. Then use the matching feature file as the recipe. The launch, doctor, evidence and cleanup steps are in [`../SKILL.md`](../SKILL.md).

## Baseline preconditions

- An instance from `../SKILL.md` → Launch, with `HG_URL` set to it.
- `pnpm -s hg doctor` returns `ok: true`, with the `env` you meant to target.
- A signed-in user whose role fits the journey. On a preview, sign up a fresh owner (`auth.md` → `auth-signup`). On :3100 or :3200, log in as a persona from `docs/personas.md` with `pnpm -s hg login <persona|email>`.
- You know whether the active workspace is a customer workspace (Brightline Studio, Nomad Dev, Kestrel Accounting). If it is, run read-only journeys only.

## Which build has which feature

As of 2026-12-05, the features below are on separate unmerged branches. Before you drive a feature, check that the build has it. A page reading "Coming in a later ticket" means the feature isn't on this build. Report that as not verified, not as a bug.

| Feature file | Ticket and branch | On a build when |
|---|---|---|
| `auth.md` | CLK-3 `t/CLK-3-auth-workspaces` | `/login` and `/signup` render forms |
| `team-roles.md` | CLK-3 `t/CLK-3-auth-workspaces` | `/team` shows a Members table |
| `catalog.md` | CLK-5 and CLK-11, `t/CLK-11-projects-page` (it includes CLK-5) | `/clients` has "Add new client" and `/projects` has "Create project" |
| `tags.md` | CLK-12 `t/CLK-12-tags` | `/tags` has "Add new tag" |
| `timer.md` | CLK-4 and CLK-7, `t/CLK-7-timer-bar` | `/tracker` has a Timer region with a Start button |

## Driving conventions

- Start every recipe from the baseline state unless its preconditions say otherwise.
- Each `hg` call opens a fresh page at the last URL. Keep steps that depend on page state (an open menu or dialog, typed text, a toast) in one call joined with `--then`. Use a separate call to prove persistence.
- Address elements by ARIA role and accessible name, or by label, exactly as quoted. Never use CSS selectors or DOM position.
- Move between pages with the sidebar links in the `Main` navigation: `Time tracker`, `Calendar`, `Reports`, `Projects`, `Clients`, `Tags`, `Team`, `Settings`. `Profile` and `Log out` are in the top bar's `Account menu` (`auth.md`).
- Each journey is tagged **read-only** or **mutating**. Run mutating journeys only on a preview, on :3100, or inside a sandbox workspace.
- Use unique names for anything you create, such as `Verify Client 1733440000`, so reruns on :3100 don't hit duplicate-name errors.

## Proof and skip reporting

- Capture the user action and the resulting state, not only the final screen.
- UI proof is an ARIA snapshot plus a screenshot, with the Hourglass top bar and workspace name visible.
- Mutation proof includes a second view after a reload or navigation.
- Name each artifact `<sub-feature-id>-<step>.<png|aria.yml>` under `docs/pr-shots/verify/<feature>/`. `hg snapshot --aria --path` writes YAML.
- Report an unreachable step with the command you tried and the precondition that was missing.
- Never report a skipped entry point as verified through a different one.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior. Four H2 sections follow, in this order:

1. `Sub-features` lists short IDs, one line per behavior.
2. `How to get to it (user POV)` lists every entry point a user has.
3. `Driving it with hg` starts with `Preconditions:`. Then labeled bullets pair each user action with an exact command and an observable result.
4. `Gotchas` lists traps that can waste a run or invalidate it.

Keep implementation details out. Name only user paths, stable handles, required state, commands and observable proof.

## Features

- [Authentication](./auth.md): sign up, log in, log out, the signed-out redirect, profile and the workspace switcher.
- [Team and roles](./team-roles.md): the members list, invites, accepting an invite, role changes, removal, workspace settings and the member view.
- [Clients and projects](./catalog.md): adding, renaming, searching, archiving and restoring clients, and creating projects (with a client made inline), editing, searching, archiving and restoring them, plus the member view.
- [Tags](./tags.md): adding, renaming, searching, archiving and restoring tags, and what members can do.
- [Timer](./timer.md): start, stop, reload, a second tab, the description and billable toggle, the start-time editor, and refused starts.
