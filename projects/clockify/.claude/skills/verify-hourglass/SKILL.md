---
name: verify-hourglass
description: "Drive the running Hourglass web app (Clockify-style time tracker) the way a user does and capture proof: launch a preview or attach to testing :3100 or production :3200, check it with `pnpm hg doctor`, drive it with `pnpm hg`, and save screenshots and ARIA snapshots per feature. Use whenever QA, a client persona, or a builder must prove behavior in the real app (login, timer, clients, projects, tags, team roles), reproduce a complaint, or check a deploy. Not for unit or integration tests."
---

# Verify Hourglass

Hourglass is one Next.js app at `projects/clockify/`. Users touch it only through the browser. This skill is the team's one way to start an instance, drive it, and keep evidence. The per-feature recipes are in [`features/`](features/README.md). Read the matching feature file before you drive it.

Run every command from `projects/clockify/` in your own worktree.

## The production rule

Production (:3200) holds paying customers' data. Each journey in `features/` is marked **read-only** or **mutating**.

| Target | Read-only journeys | Mutating journeys |
|---|---|---|
| Preview (:3300–3399, throwaway DB) | yes | yes |
| Testing (:3100) | yes | yes |
| Production (:3200), customer workspaces **Brightline Studio, Nomad Dev, Kestrel Accounting** | yes, as that customer would | **never** |
| Production (:3200), sandbox workspaces (Power User Sandbox, Breaker Sandbox, Newcomer, Sandbox Alpha, Sandbox Beta, or a fresh `<persona>+<n>@sandbox.hourglass.test` sign-up) | yes | yes, only inside the sandbox |

- Read-only means navigating, searching, filtering, opening dialogs and cancelling them, and capturing evidence. Anything that writes is mutating: Start or Stop, Add, Save, Create, Rename, Archive, Restore, Invite, Remove, Accept. Logging in is allowed everywhere.
- `pnpm hg` enforces this. `click`, `fill` and `timer start|stop` refuse with `{"ok":false,"error":"customer workspace"}` while the active workspace is a customer one, on any port. Don't work around the guard with raw Playwright, curl, SQL or an MCP tool. If a journey needs a write in a customer workspace, it belongs in a sandbox or on a preview.
- Never write to a production database directly. TEAM.md → "Environments and data".

## Launch

Pick one target. Prefer a fresh preview for anything mutating.

**Fresh preview** (your branch's code, an empty migrated database, a port in 3300–3399):

```bash
pnpm install --frozen-lockfile        # once per worktree
mkdir -p .ai-setup/runs                 # gitignored
LOG=.ai-setup/runs/preview-$$.log
pnpm pipeline preview > "$LOG" 2>&1 &
PREVIEW_PID=$!
# Ready when the log has the "preview ready" line. The build alone takes 1–3 minutes.
until grep -q "preview ready:" "$LOG"; do sleep 5; kill -0 $PREVIEW_PID || { tail -40 "$LOG"; break; }; done
export HG_TARGET=$(grep -o "preview ready: http://127.0.0.1:[0-9]*" "$LOG" | awk '{print $3}')
echo "$HG_TARGET pid=$PREVIEW_PID"
```

- The ready line reads `preview ready: http://127.0.0.1:33NN  (database preview_<ms>_<hex>; Ctrl-C stops the server and drops the database)`. pnpm prefixes it with `. pipeline:preview: `, and the `grep -o` above allows for that.
- Usable means `GET $HG_TARGET/api/health` returns `200` with `"db":"ok"`. Doctor checks this.
- The preview database has the schema and **no data**: no personas, no clients, no tags. Sign up a fresh sandbox user first (`features/auth.md` → `auth-signup`).
- Keep `PREVIEW_PID`. Cleanup stops exactly that process.

**Attach to testing**: `export HG_TARGET=http://127.0.0.1:3100`. This is the staging copy of `main`, run by the pipeline in Docker (`app-test`). If it is down, use a preview. Don't start or restart it yourself.

**Attach to production**: `export HG_TARGET=http://127.0.0.1:3200`. This is Docker `app-prod`, changed only by `pnpm pipeline deploy`. Read the production rule above before your first command.

`pnpm pipeline status` lists every environment's container and app health at once.

## Doctor

Run this first, and again whenever anything looks off (an unexpected page, a refused command, a timeout):

```bash
pnpm -s hg doctor
```

It prints one JSON object: the target URL, the `/api/health` `version` and `env`, and `PERSONA_PASSWORD: set|missing`, never the value. It exits non-zero when the port is outside 3100, 3200 and 3300–3399, or when health fails.

Drive only when all of these hold:

- `ok` is `true`.
- `env` matches the target you meant: `preview` for 33NN, `testing` for 3100, `production` for 3200.
- `version` is the build you are verifying. It is the short git SHA of `HEAD` when the app was built (`next.config.ts` bakes it in). For a preview, it must equal `git rev-parse --short HEAD`. Uncommitted changes are in the build but not in the SHA, so commit before you launch. For :3100 and :3200, it must match the SHA the deploy reported.
- For persona logins, `PERSONA_PASSWORD` is `set`. If it is `missing`, run `pnpm personas:init` (where it exists) or copy `.env.personas` from the main checkout with `cp`, without printing it.

Until CLK-34 merges `pnpm hg`, use this read-only stand-in: `curl -s "$HG_TARGET/api/health"`. It returns `{"status":"ok","env":"…","version":"…","db":"ok"}`.

## Drive

`pnpm hg` (`scripts/hg.ts`, CLK-34) is a Playwright driver. Each call prints one JSON object (`{"ok":true,…}`, or `{"ok":false,"error":…}` with a non-zero exit). A persistent browser profile under `.ai-setup/hg/` keeps the session between calls. The target is `--target <url>`, else `HG_TARGET`, else the newest preview.

Use `pnpm -s hg` so pnpm's banner doesn't land in stdout ahead of the JSON.

| Command | What it does | Mutating |
|---|---|---|
| `pnpm -s hg doctor` | health, target and persona-env check | no |
| `pnpm -s hg login <email>` | logs in with `PERSONA_PASSWORD` from `.env.personas` | no |
| `pnpm -s hg click --role <role> --name "<accessible name>"` | clicks the element with that ARIA role and name | yes |
| `pnpm -s hg fill --label "<label>" --value "<text>"` | types into the field with that label | yes |
| `pnpm -s hg snapshot --aria` | the page's accessibility tree, as JSON | no |
| `pnpm -s hg screenshot <path>` | a PNG of the current page | no |
| `pnpm -s hg timer start [--description "<d>"]` · `stop` · `state` | the tracker's timer bar | start and stop: yes |

Driving rules:

- Address elements by role and accessible name, or by label. The feature files list the real names. Never use CSS selectors, coordinates or tab order.
- Move between pages the way a user does, by clicking the sidebar link (`--role link --name "Clients"`). There is no `goto`.
- After each action, assert on the resulting state, usually with `snapshot --aria`, before the next action. Wait for the state you expect. Never wait a fixed time.
- `click` and `fill` count as mutating even when the click only follows a link or types a search, so the guard refuses them in customer workspaces. Read-only journeys there can use only `login`, `snapshot` and `screenshot`, which means only the page `login` lands on (`/tracker`). Until `hg` gains a read-only way to navigate, report other customer-workspace journeys as not driven and repeat them in a sandbox.
- Next.js puts a route announcer on every page: an element with `role=alert` that holds the page title, such as `Clients · Hourglass`. A form error is a second `alert`. Pick the error out by its text, never as "the alert".
- Some journeys need a native `<select>`, a `confirm()` dialog or a second signed-in user. The first `hg` has no command for these. Each feature file's Gotchas names the step. Report the step as not driven, and don't swap in a different path.

## Evidence

Save evidence under `docs/pr-shots/verify/<feature>/`. `<feature>` is the feature file's name (`auth`, `timer`, `catalog`, `tags`, `team-roles`). Name each file after the sub-feature ID and the step:

```bash
mkdir -p docs/pr-shots/verify/catalog
pnpm -s hg screenshot docs/pr-shots/verify/catalog/catalog-client-add-after.png
pnpm -s hg snapshot --aria > docs/pr-shots/verify/catalog/catalog-client-add-after.aria.json
```

Proof standards:

- Drive the real user path: the same buttons and fields a user would use. Don't call server actions, internal setters or test-only endpoints.
- Capture the action and the resulting state, not only the final screen. For a mutation, take one capture before and one after.
- Prove persistence from a second view. Reload or navigate away and back, then capture again, because a toast alone proves nothing.
- Each capture shows the app identity: the Hourglass top bar with the workspace name.
- When you drive with plain Playwright instead of `hg`, save `locator('body').ariaSnapshot()` as `<id>-<step>.aria.yml`, and say so in `RUN.md`.
- Record a run log next to the captures, `docs/pr-shots/verify/<feature>/RUN.md`. It holds the target, the `doctor` JSON, the date, and for each step the sub-feature ID, the command, its JSON output and the files it produced. Leave secrets out.
- Report a step you could not drive as **not verified**, with the command you tried and the precondition that was missing. Never report it as verified through a different path.

## Cleanup

Stop only what you started. Never kill by process name or port.

```bash
kill -INT "$PREVIEW_PID"     # the pipeline stops the server and drops the throwaway database
wait "$PREVIEW_PID" 2>/dev/null
pnpm pipeline status          # your preview's port no longer answers
ls docs/pr-shots/verify/*/    # the evidence is still there
```

- After the SIGINT, pnpm prints `× "pnpm pipeline" failed`. That's expected, because the pipeline exits with 130.
- Use SIGINT, not SIGKILL. SIGKILL skips the cleanup that drops the database. If that happens, the next `pnpm pipeline ci` sweeps throwaway databases older than 2 hours.
- Data you created on :3100 stays. On :3200 you only ever created data inside a sandbox. List what you created in `RUN.md`.
- To clear the `hg` session, delete `.ai-setup/hg/` in your own worktree. Never delete another worktree's.
- Cleanup never deletes `docs/pr-shots/verify/`.

## Helpers

This skill ships no scripts of its own. It uses the project's commands:

- `pnpm hg <command>` (`scripts/hg.ts`): the driver, described under Drive. It arrives with CLK-34. Until then, drive with Playwright from a short script, following the same feature recipes, and say so in `RUN.md`. Import it from the project's `node_modules/@playwright/test`, and launch the headless shell that `playwright.config.ts` picks. `docs/pr-shots/verify/auth/RUN.md` and `catalog/RUN.md` record a run done this way.
- `pnpm pipeline preview`: starts a throwaway instance (Launch).
- `pnpm pipeline status`: shows every environment's containers and health.
- `curl -s "$HG_TARGET/api/health"`: a read-only health and version check.

Keeping it true: when a route, label or flow changes, update the matching file in `features/` in the same PR. To review the whole map against the app, run pstack's `maintain-verification-skill`.
