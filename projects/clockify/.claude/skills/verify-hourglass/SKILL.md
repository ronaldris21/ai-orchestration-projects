---
name: verify-hourglass
description: "Drive the running Hourglass web app (Clockify-style time tracker) the way a user does and capture proof: launch a preview or attach to testing :3100 or production :3200, check it with `pnpm hg doctor`, drive it with `pnpm hg`, and save screenshots and ARIA snapshots per feature. Use whenever QA, a client persona, or a builder must prove behavior in the real app (login, timer, clients, projects, tags, team roles), reproduce a complaint, or check a deploy. Not for unit or integration tests."
---

# Verify Hourglass

Hourglass is one Next.js app at `projects/clockify/`. Users touch it only through the browser. This skill is the team's one way to start an instance, drive it, and keep evidence. The per-feature recipes are in [`features/`](features/README.md). Read the matching feature file before you drive it.

Run every command from `projects/clockify/` in your own worktree.

## The production rule

Production (:3200) holds paying customers' data. Each journey in `features/` is marked **read-only** or **mutating**. The journey's tag decides where it may run.

| Target | Read-only journeys | Mutating journeys |
|---|---|---|
| Preview (:3300–3399, throwaway DB) | yes | yes |
| Testing (:3100) | yes | yes |
| Production (:3200), customer workspaces **Brightline Studio, Nomad Dev, Kestrel Accounting** | yes, as that customer would | **never** |
| Production (:3200), sandbox workspaces (Power User Sandbox, Breaker Sandbox, Newcomer, Sandbox Alpha, Sandbox Beta, or a fresh `<persona>+<n>@sandbox.hourglass.test` sign-up) | yes | yes, only inside the sandbox |

- Read-only means following links, switching tabs, typing into a search box, and capturing evidence. Anything that writes is mutating: Start or Stop, Add, Save, Create, Rename, Archive, Restore, Invite, Remove, Accept. Logging in is allowed everywhere.
- Never write to a production database directly, from any tool. TEAM.md → "Environments and data".

`pnpm hg` backs the rule up with a guard. The guard decides from the step's form, not from what the step does:

- **Customer workspace**: the workspace name in the page header contains the word `Brightline`, `Nomad` or `Kestrel`, in any case, on any port. In one, every mutating step fails with `{"ok":false,"error":"customer workspace",…}` and exit code 1.
- **Read-only steps**, which always run: `doctor`, `login`, `snapshot`, `screenshot`, `timer state`. Also these:
  - `click --role link` and `click --role tab`.
  - `click` on a shell control, whatever its role: `--name` is `Account menu`, `Open menu`, `Collapse sidebar`, `Expand sidebar`, `Help`, `Notifications`, `Close` or `Log out`, in any case.
  - `fill` without `--submit`.
- **Mutating steps**, refused in customer workspaces: every other `click` (buttons, menu items, radios, checkboxes), `fill … --submit` (it presses Enter), and `timer start` and `timer stop`.
- A mutating step on a page with no workspace in its header fails with `workspace unknown: no workspace name in the page header`. The exceptions are `/login`, `/signup`, `/invite/<token>` and `/welcome`, where that's normal.

The guard is a backstop, not permission. A read-only journey can need a step the guard counts as mutating, such as opening a row's `More actions for …` button. That step fails in a customer workspace, so report the journey as not driven there and repeat it in a sandbox. Never work around a refusal with raw Playwright, curl, SQL or an MCP tool.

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
export HG_URL=$(grep -o "preview ready: http://127.0.0.1:[0-9]*" "$LOG" | awk '{print $3}')
echo "$HG_URL pid=$PREVIEW_PID"
```

- The ready line reads `preview ready: http://127.0.0.1:33NN  (database preview_<ms>_<hex>; Ctrl-C stops the server and drops the database)`. pnpm prefixes it with `. pipeline:preview: `, and the `grep -o` above allows for that.
- Usable means `GET $HG_URL/api/health` returns `200` with `"db":"ok"`. Doctor checks this.
- The preview database has the schema and **no data**: no personas, no clients, no tags. Sign up a fresh sandbox user first (`features/auth.md` → `auth-signup`).
- Keep `PREVIEW_PID`. Cleanup stops exactly that process.

**Attach to testing**: `export HG_URL=http://127.0.0.1:3100`. This is the staging copy of `main`, run by the pipeline in Docker (`app-test`). If it is down, use a preview. Don't start or restart it yourself.

**Attach to production**: `export HG_URL=http://127.0.0.1:3200`. This is Docker `app-prod`, changed only by `pnpm pipeline deploy`. Read the production rule above before your first command.

`hg` picks its target in this order: `--url <url>` or `--target <url>` on the command, then `HG_URL`, then `HG_TARGET`, then `http://localhost:3100`. An `HG_URL` left over in your shell beats `HG_TARGET`, so always set `HG_URL`. Run `pnpm -s hg doctor` to see which target won.

`pnpm pipeline status` lists every environment's container and app health at once.

## Doctor

Run this first, and again whenever anything looks off (an unexpected page, a refused command, a timeout):

```bash
pnpm -s hg doctor
```

Real output from a preview:

```json
{"ok":true,"command":"doctor","url":"http://127.0.0.1:3337","port":3337,"portAllowed":true,"health":{"httpStatus":200,"status":"ok","env":"preview","version":"cffdc88","db":"ok"},"personaPassword":{"name":"PERSONA_PASSWORD","set":false,"source":null}}
```

It exits 1 with `port N is not allowed: use 3100, 3200 or 3300-3399` for any other port, including dev's :3000, and 1 with `health check failed` when health doesn't answer 200. It never prints the password. `personaPassword.source` is `env` (your shell) or `.env.personas`. `doctor` runs alone, never inside a `--then` chain.

Drive only when all of these hold:

- `ok` is `true`.
- `health.env` matches the target you meant: `preview` for 33NN, `testing` for 3100, `production` for 3200.
- `health.version` is the build you are verifying. It is the short git SHA of `HEAD` when the app was built (`next.config.ts` bakes it in). For a preview, it must equal `git rev-parse --short HEAD`. Uncommitted changes are in the build but not in the SHA, so commit before you launch. For :3100 and :3200, it must match the SHA the deploy reported.
- For persona logins, `personaPassword.set` is `true`. If it is `false`, run `pnpm personas:init` (where it exists) or copy `.env.personas` from the main checkout with `cp`, without printing it.

## Drive

`pnpm hg` (`scripts/hg.ts`, CLK-34) is a Playwright driver. Run `pnpm -s hg --help` for the usage of the build you have.

**How a call works.** Each call starts a headless browser and opens a **fresh page** at the URL the previous call ended on, carrying that call's session. It runs its steps, saves the session and the final URL, and closes. So:

- Page state doesn't survive between calls. That covers an open menu or dialog, text typed but not submitted, and a toast. Put dependent steps in **one call** joined with `--then`.
- The URL and the login do survive. A new call is a hard reload of the last page, which makes it the persistence check.
- The session lives in `.ai-setup/runs/hg/<run>.json` (gitignored, mode 600). `<run>` comes from `--run <id>`, else `HG_RUN`, else `default`. Use one run ID per signed-in user, such as `HG_RUN=clk33-owner` and `HG_RUN=clk33-member`, to hold two users at once. A saved session for a different origin is ignored.

**Output.** A single step prints its result: `{"ok":true,"command":…,"url":…,"workspace":…,"customerWorkspace":…}`. A chain prints `{"ok":…,"steps":[…]}` and stops at the first failed step. A step failure exits 1, and a usage error exits 2 with `usage` in the JSON. pnpm echoes `$ tsx scripts/hg.ts <args>` to **stderr**, even with `-s`, and that echo includes every `--value`. Never pass a secret as an argument.

| Command | What it does | Guard |
|---|---|---|
| `pnpm -s hg doctor` | target, health and persona-password check | read-only |
| `pnpm -s hg login <persona\|email>` · `login --email <email>` | clears cookies, then logs in with `PERSONA_PASSWORD`. `<persona>` is a persona file name from `docs/personas.md` (`freelancer`, `agency-owner`) or an email's local part (`security-a`) | read-only |
| `pnpm -s hg click --role <role> --name "<name>"` | clicks the one visible element with that ARIA role and exact accessible name | read-only for `link`, `tab` and shell controls; else mutating |
| `pnpm -s hg fill --label "<label>" --value "<text>" [--submit]` | fills the one visible field with that exact label. `--submit` presses Enter | read-only without `--submit` |
| `pnpm -s hg fill --role <role> --name "<name>" --value "<text>" [--submit]` | the same, addressing the field by role and name | read-only without `--submit` |
| `pnpm -s hg snapshot --aria [--path <file>]` | the page's accessibility tree as YAML. Without `--path` it goes in the JSON's `aria` field. With `--path` it's written to the file, and the JSON reports `path` and `lines` | read-only |
| `pnpm -s hg screenshot --path <file>` | a full-page PNG | read-only |
| `pnpm -s hg timer start [--description "<d>"]` · `timer stop` · `timer state` | goes to `/tracker` and drives the `Timer` region. Reports `running`, `description` and `elapsed` | start and stop: mutating |

Example: sign up a fresh owner on a preview and land on the tracker, in one call. Run on a preview of `cffdc88`.

```bash
R=$(date +%s); PW=$(openssl rand -base64 12 | tr -d '/+=')   # throwaway, not PERSONA_PASSWORD
pnpm -s hg click --role link --name "Create an account" \
  --then fill --label "Your name" --value "Verify Owner" \
  --then fill --label "Email" --value "verify+$R@sandbox.hourglass.test" \
  --then fill --label "Password" --value "$PW" \
  --then fill --label "Workspace name" --value "Verify $R" \
  --then click --role button --name "Create account" \
  --then click --role link --name "Time tracker"
```

Driving rules:

- Address elements by role and exact accessible name, or by exact label. The feature files list the real names. Never use CSS selectors, coordinates or tab order. A step fails with `no visible <role> named "<name>"` after waiting 5 s, or with `N visible elements match …` when the name isn't unique.
- Move between pages by clicking sidebar links (`--role link --name "Clients"`). Each call reopens the last URL, so you don't need to navigate again between calls.
- **A click returns as soon as it lands. It doesn't wait for a server action to finish.** Snapshotting in the same call can show the page from before the server answered, and a call can end before a sign-up's session cookie arrives. To see the result in the same call, chain a step whose element exists only in the resulting state. It waits up to 5 s for that element: after `Create account`, add `--then click --role link --name "Time tracker"`. Or check from a fresh call. A same-call snapshot that lacks the expected state is inconclusive, not a failure.
- Read the state you expect with `snapshot --aria` before you rely on it. Never wait a fixed time.
- Next.js puts a route announcer on every page: an element with `role=alert` that holds the page title, such as `Clients · Hourglass`. A form error is a second `alert`. Find the error by its text in the snapshot, never as "the alert".
- The `hg` at `cffdc88` has no `goto`, `select` (for native `<select>` elements), `reload`, dialog (`confirm()`) handling, or click-by-label. A fresh call stands in for `reload`. Each feature file's Gotchas names the steps these gaps block. Report those steps as not driven, and don't swap in a different path. When `pnpm -s hg --help` lists a new command, update the feature files.

## Evidence

Save evidence under `docs/pr-shots/verify/<feature>/`. `<feature>` is the feature file's name (`auth`, `timer`, `catalog`, `tags`, `team-roles`). Name each file after the sub-feature ID and the step. Capture right after the action, in the same call:

```bash
D=docs/pr-shots/verify/catalog
pnpm -s hg fill --label "New client name" --value "Verify Client $R" \
  --then click --role button --name "Add" \
  --then screenshot --path $D/catalog-client-add-after.png \
  --then snapshot --aria --path $D/catalog-client-add-after.aria.yml
# persistence: a fresh call reloads the same page
pnpm -s hg screenshot --path $D/catalog-client-add-reloaded.png --then snapshot --aria --path $D/catalog-client-add-reloaded.aria.yml
```

Proof standards:

- Drive the real user path: the same buttons and fields a user would use. Don't call server actions, internal setters or test-only endpoints.
- Capture the action and the resulting state, not only the final screen. For a mutation, take one capture before and one after.
- Prove persistence from a second view, which is a fresh call. A toast alone proves nothing.
- Each capture shows the app identity: the Hourglass top bar with the workspace name.
- Scrub secrets before you commit. ARIA snapshots and screenshots of `/team` contain live invite links. Run `sed -i '' -E 's#/invite/[A-Za-z0-9_-]+#/invite/<token>#g' <file>.aria.yml`, and don't commit a screenshot that shows a link.
- Record a run log next to the captures, `docs/pr-shots/verify/<feature>/RUN.md`. It holds the target, the `doctor` JSON, the date, and for each step the sub-feature ID, the command, its JSON output and the files it produced. Leave secrets out.
- Report a step you could not drive as **not verified**, with the command you tried and the precondition that was missing. Never report it as verified through a different path.

## Cleanup

Stop only what you started. Never kill by process name or port.

```bash
kill -INT "$PREVIEW_PID"     # the pipeline stops the server and drops the throwaway database
wait "$PREVIEW_PID" 2>/dev/null
pnpm pipeline status          # your preview's port no longer answers
rm -f .ai-setup/runs/hg/"${HG_RUN:-default}".json   # your hg session, in your worktree only
ls docs/pr-shots/verify/*/    # the evidence is still there
```

- After the SIGINT, pnpm prints `× "pnpm pipeline" failed`. That's expected, because the pipeline exits with 130.
- Use SIGINT, not SIGKILL. SIGKILL skips the cleanup that drops the database. If that happens, the next `pnpm pipeline ci` sweeps throwaway databases older than 2 hours.
- Data you created on :3100 stays. On :3200 you only ever created data inside a sandbox. List what you created in `RUN.md`.
- Delete only your own run's session files. Never touch another worktree's `.ai-setup/runs/hg/`.
- Cleanup never deletes `docs/pr-shots/verify/`.

## Helpers

This skill ships no scripts of its own. It uses the project's commands:

- `pnpm hg <command>` (`scripts/hg.ts`, CLK-34): the driver, described under Drive. On a build without it, drive with plain Playwright from a short script, following the same recipes, and say so in `RUN.md`. `docs/pr-shots/verify/auth/RUN.md` and `catalog/RUN.md` record a run done that way.
- `pnpm pipeline preview`: starts a throwaway instance (Launch).
- `pnpm pipeline status`: shows every environment's containers and health.

Keeping it true: when a route, label, flow or `hg` command changes, update the matching file in `features/` in the same PR. To review the whole map against the app, run pstack's `maintain-verification-skill`.
