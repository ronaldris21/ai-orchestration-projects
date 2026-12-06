# Hourglass verification map

This directory is the maintained source for verifying Hourglass's user-facing behavior. Read this index before you drive the app. Then use the matching feature file as the recipe. The launch, doctor, evidence and cleanup steps are in [`../SKILL.md`](../SKILL.md).

## Baseline preconditions

- An instance from `../SKILL.md` → Launch, with `HG_URL` set to it.
- `HG_RUN` set to your agent name (`export HG_RUN=<your-agent-name>`). Every `login` and every recipe marked **writes** exits 2 without it, with `login and writes need a session of your own: set HG_RUN (or --run) to your agent name`.
- `pnpm -s hg doctor` returns `ok: true`, with the `env` you meant to target.
- A signed-in user whose role fits the journey. On a preview, sign up a fresh owner (`auth.md` → `auth-signup`). On :3100 or :3200, log in as a persona from `docs/personas.md` with `pnpm -s hg login <persona|email>`.
- You know whether the active workspace is a customer workspace (Brightline Studio, Nomad Dev, Kestrel Accounting). If it is, or if the target is :3200, run read-only journeys only.

## Which build has which feature

As of 2026-12-06, `dev` has every feature below. Only `pnpm hg` itself is still on an unmerged branch, so on `dev` builds copy it in or merge CLK-34 locally. Before you drive a feature, check that the build has it. A page reading "Coming in a later ticket" means the feature isn't on this build. Report that as not verified, not as a bug.

| Feature file | Ticket and branch | On a build when |
|---|---|---|
| `auth.md` | CLK-3, on `dev` | `/login` and `/signup` render forms |
| `team-roles.md` | CLK-3, on `dev` | `/team` shows a Members table |
| `catalog.md` | CLK-5 and CLK-11, on `dev` | `/clients` has "Add new client" and `/projects` has "Create project" |
| `tags.md` | CLK-12, on `dev` | `/tags` has "Add new tag" |
| `timer.md` | CLK-4, CLK-7 and CLK-8, on `dev` | `/tracker` has a Timer region with a Start button |
| the `hg` driver | CLK-34 `t/CLK-34-hg-driver-cli` | `pnpm -s hg --help` prints the usage |

## Driving conventions

- Start every recipe from the baseline state unless its preconditions say otherwise.
- Each `hg` call opens a fresh page at the last URL. Keep steps that depend on page state (an open menu or dialog, typed text, a toast) in one call joined with `--then`. Use a separate call to prove persistence.
- Address elements by ARIA role and accessible name, or by label, exactly as quoted. Never use CSS selectors or DOM position.
- Move between pages with the sidebar links in the `Main` navigation: `Time tracker`, `Calendar`, `Reports`, `Projects`, `Clients`, `Tags`, `Team`, `Settings`. `Profile` and `Log out` are in the top bar's `Account menu` (`auth.md`).
- Each sub-feature is tagged **read-only** or **mutating**, and each recipe that `hg` counts as a login or a write says so in its label (**login**, **writes**). The label follows the guard's rule, not the app's: a form login's `Log in` click and the switcher's `click --text` are **writes**, and so they need `HG_RUN`. Run mutating journeys only on a preview or :3100, never in a customer workspace. `hg` refuses every write on :3200, and lets only GET requests and the login POST out. So :3200 recipes are look-only: log in, navigate, snapshot. To end a :3200 session, delete the run's session files instead of logging out.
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
