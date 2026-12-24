---
name: verify-hourglass
description: "Drive the running Hourglass web app (Clockify-style time tracker) the way a user does and capture proof: launch a preview or attach to testing :3100 or production :3200 (read-only), check it with `pnpm hg doctor`, drive it with `pnpm hg`, and save screenshots and ARIA snapshots per feature. Use whenever QA, a client persona, or a builder must prove behavior in the real app (login, timer, clients, projects, tags, team roles), reproduce a complaint, or check a deploy. Not for unit or integration tests."
---

# Verify Hourglass

Hourglass is one Next.js app at `projects/hourglass/`. Users touch it only through the browser. This skill is the team's one way to start an instance, drive it, and keep evidence. The per-feature recipes are in [`features/`](features/README.md). Read the matching feature file before you drive it.

Run every command from `projects/hourglass/` in your own worktree.

## The production rule

Production (:3200) holds paying customers' data. Each journey in `features/` is marked **read-only** or **mutating**. The journey's tag decides where it may run.

| Target | Read-only journeys | Mutating journeys |
|---|---|---|
| Preview (:3300–3399, throwaway DB) | yes | yes |
| Testing (:3100) | yes | yes |
| Dev (:3000, the shared `app-dev` container) | yes | yes, with sandbox data only (a fresh sign-up), never in a customer workspace |
| Production (:3200), any workspace | look-only: log in, navigate, snapshot and screenshot | **never with `hg`**. Run the journey on a preview or :3100 instead |

- Read-only means following links, switching tabs, and capturing evidence. Anything that writes is mutating: Start or Stop, Add, Save, Create, Rename, Archive, Restore, Invite, Remove, Accept. `hg` also counts every `fill` and `select` as mutating, even a search box, because a field can autosave. Open a filtered URL instead (`goto "/clients?q=…"`). Logging in is allowed everywhere, with `HG_RUN` set.
- On :3200, `hg` refuses every mutating step with `production (:3200) is read-only for hg`, in sandboxes (Power User Sandbox, Breaker Sandbox, the twins, `<persona>+<n>@sandbox.hourglass.test` sign-ups) as well as in customer workspaces. A sandbox write on production is a manual persona journey outside this skill.
- On :3200, `hg` also limits the browser's network. Only `GET`, `HEAD` and `OPTIONS` go out, plus the login form's `POST` to `/login` (which creates a session row). Every other request is blocked, as is every WebSocket, and the step's JSON lists each one under `blocked`. Server actions are POSTs, so anything that calls one does nothing on :3200, even when the guard allows the click. That includes menu logout and background refreshes such as the timer bar's. So a :3200 recipe is look-only: `login`, `goto`, `reload`, `click --role link`, `snapshot` and `screenshot`. To filter a list there, open the URL (`goto "/clients?q=…"`); a `fill` or `select` is refused. End a :3200 session by deleting your run's session files (Cleanup), not by logging out.
- Never write to a production database directly, from any tool. TEAM.md → "Environments and data".

`pnpm hg` enforces the rule. It checks the target first, then the workspace. Both checks go by the step's form, not by what the step actually does:

- **Target.** Only `localhost`, `127.0.0.1`, `[::1]` and `hourglass.localhost` (production's name, CLK-181) are accepted. Any other host exits 2 with `--url host must be localhost, 127.0.0.1, [::1] or hourglass.localhost, got <host>`. A `localhost` or `127.0.0.1` URL on port 3200 is opened as `http://hourglass.localhost:3200`: production answers only under that name. Ports 3000, 3100 and 3300–3399 allow writes. Port 3200 allows reads only: every mutating step fails there with `production (:3200) is read-only for hg` and exit code 1. Any other port is refused outright.
- **Customer workspace**: the workspace name in the page header contains the word `Brightline`, `Nomad` or `Kestrel`, in any case. On a page without a header, such as an invite, the check reads the page's heading instead (`Join Brightline Studio`). In a customer workspace, every mutating step fails with `{"ok":false,"error":"customer workspace",…}` and exit code 1. This also covers a customer-named workspace on a preview or :3100.
- **Read-only steps**, which always run: `doctor`, `login`, `goto`, `reload`, `snapshot`, `screenshot`, `timer state`, `confirm` and `dismiss`. Also these:
  - `click --role link` and `click --role tab`.
  - Any `click` whose name, label or text is a shell control: `Account menu`, `Open menu`, `Collapse sidebar`, `Expand sidebar`, `Help`, `Notifications`, `Close` or `Log out`, in any case.
- **Mutating steps**, refused on :3200 and in customer workspaces:
  - Every other `click`: buttons, menu items, radios, checkboxes. It also includes a link clicked by `--label` or `--text` instead of `--role link`.
  - Every `fill` and every `select`, with or without `--submit`. The timer bar's Description autosaves on change and on blur, so no fill is safe to call read-only.
  - `timer start` and `timer stop`.
- A mutating step on a page with no workspace in its header fails with `workspace unknown: no workspace name in the page header`. The exceptions are `/login`, `/signup`, `/invite/<token>` and `/welcome`, where that's normal.
- **Run name.** `login` and every mutating step also need a named run (Drive → How a call works). Without one, the call exits 2 before a browser opens.

Checked in a workspace named `Kestrel Guard …` with the merged driver's rules (`scripts/hg/policy.ts`, CLK-34 on `dev`): `goto`, the `Projects` link and `click --label "Account menu"` run. A `click --role button --name "Add"`, any `fill`, any `select` and `timer start` are refused with `customer workspace`. `doctor --url http://127.0.0.1:3200` reports `"access":"read"`, and a `click --role button --name "Log in"` on production's `/login` is refused with `production (:3200) is read-only for hg` before it runs.

The guard is a backstop, not permission:

- A read-only journey can need a step the guard counts as mutating, such as opening a row's `More actions for …` button. That step fails in a customer workspace and anywhere on :3200, so report the journey as not driven there and repeat it on a preview or :3100.
- The guard goes by the step's form, so it is stricter than the app: a form login's `Log in` click and the workspace switcher's `click --text` count as mutating, though they write nothing but the session. The journey's tag, not the guard, says whether it may run in a customer workspace.
- Never work around a refusal with raw Playwright, curl, SQL or an MCP tool.

## Launch

First name your run, once per shell. `login` and every write refuse without it:

```bash
export HG_RUN=<your-agent-name>        # e.g. builder-clk33, qa-clk12: letters, digits, - and _
```

Pick one target. Prefer a fresh preview for anything mutating.

**Fresh preview** (your branch's code, an empty migrated database, a port in 3300–3399):

```bash
pnpm install --frozen-lockfile        # once per worktree
mkdir -p .ai-setup/runs                 # gitignored
LOG=.ai-setup/runs/preview-$$.log
pnpm pipeline preview > "$LOG" 2>&1 &
# Ready when the log has the "preview ready" line. The build alone takes 1–3 minutes. Stops waiting after 6 minutes.
for _ in $(seq 72); do grep -qE "preview (ready|stopped):|already running|could not claim|pipeline preview failed" "$LOG" && break; sleep 5; done
grep -q "preview ready:" "$LOG" || tail -40 "$LOG"
export HG_URL=$(grep -o "preview ready: http://127.0.0.1:[0-9]*" "$LOG" | awk '{print $3}')
echo "$HG_URL"
```

You can also start `pnpm pipeline preview > "$LOG" 2>&1` with the Bash tool's `run_in_background` and run the poll after it.

- The ready line reads `preview ready: http://127.0.0.1:33NN  (database preview_<ms>_<hex>; Ctrl-C stops the server and drops the database)`. pnpm prefixes it with `. pipeline:preview: `, and the `grep -o` above allows for that.
- Usable means `GET $HG_URL/api/health` returns `200` with `"db":"ok"`. Doctor checks this.
- The preview database has the schema and **no data**: no personas, no clients, no tags. Sign up a fresh sandbox user first (`features/auth.md` → `auth-signup`).
- The preview records its processes in `.ai-setup/.state/preview/<branch>.json` in your worktree (the branch is URI-encoded: `t/x` is stored as `t%2Fx.json`), one preview per worktree and branch. Cleanup (`pnpm run pipeline preview --stop`) reads that file.

**Attach to testing**: `export HG_URL=http://127.0.0.1:3100`. This is the staging copy of `main`, run by the pipeline in Docker (`app-test`). If it is down, use a preview. Don't start or restart it yourself.

**Attach to production**: `export HG_URL=http://hourglass.localhost:3200`. This is Docker `app-prod`, changed only by `pnpm run pipeline deploy --env production`. `hg` only reads here. Read the production rule above before your first command.

`hg` picks its target in this order: `--url <url>` or `--target <url>` on the command, then `HG_URL`, then `HG_TARGET`, then `http://localhost:3100`. An `HG_URL` left over in your shell beats `HG_TARGET`, so always set `HG_URL`. The host must be `localhost`, `127.0.0.1`, `[::1]` or `hourglass.localhost`. Run `pnpm -s hg doctor` to see which target won and what it allows.

`pnpm pipeline status` lists every environment's container and app health at once.

## Doctor

Run this first, and again whenever anything looks off (an unexpected page, a refused command, a timeout):

```bash
pnpm -s hg doctor
```

Real output from a preview (`257c5e2`):

```json
{"ok":true,"command":"doctor","url":"http://127.0.0.1:3383","port":3383,"portAllowed":true,"access":"write","health":{"httpStatus":200,"status":"ok","env":"preview","version":"e776ee4","db":"ok"},"personaPassword":{"name":"PERSONA_PASSWORD","set":false,"source":null}}
```

- `access` is `write` on 3000, 3100 and 3300–3399, and `read` on 3200.
- Any other port exits 1 with `port N is not allowed: use localhost on 3000, 3100 or 3300-3399 (read and write) or hourglass.localhost:3200 (production, read only)`, and `access` is `none`.
- If health doesn't answer 200, it exits 1 with `health check failed`.
- It never prints the password. `personaPassword.source` is `env` (your shell) or `.env.personas`.
- `doctor` runs alone, never inside a `--then` chain. It needs no run name.

Drive only when all of these hold:

- `ok` is `true`.
- `health.env` matches the target you meant: `preview` for 33NN, `testing` for 3100, `production` for 3200.
- `access` is `write` if the journey is mutating.
- `HG_RUN` is set (`echo "$HG_RUN"`) if the journey logs in or writes.
- `health.version` is the build you are verifying. It is the short git SHA of `HEAD` when the app was built (`next.config.ts` bakes it in). For a preview, it must equal `git rev-parse --short HEAD`. Uncommitted changes are in the build but not in the SHA, so commit before you launch. For :3100 and :3200, it must match the SHA the deploy reported.
- For persona logins, `personaPassword.set` is `true`. If it is `false`, run `pnpm personas:init` (where it exists) or copy `.env.personas` from the main checkout with `cp`, without printing it.

## Drive

`pnpm hg` (`scripts/hg.ts`, `scripts/hg/`, CLK-34, merged into `dev`) is a Playwright driver. Run `pnpm -s hg --help` for the usage of the build you have.

**How a call works.** Each call starts a headless browser and opens a **fresh page** at the URL the previous call ended on, carrying that call's session. It runs its steps, saves the session and the final URL, and closes. So:

- Page state doesn't survive between calls. That covers an open menu or dialog, text typed but not submitted, and a toast. Put dependent steps in **one call** joined with `--then`.
- The URL and the login do survive. A new call starts where the last one ended, so `goto` is needed only to change pages.
- Sessions are saved in `.ai-setup/runs/hg/<run>.json`, or `<run>.<session>.json` for a named session (gitignored, mode 600). `<run>` comes from `--run <id>`, else `HG_RUN`, else `default`. `<session>` comes from `--session <name>`, else `HG_SESSION`, else `default`. IDs are 1–64 letters, digits, `-` and `_`.
- **`login` and every mutating step need a run of your own.** If the run is `default`, the call exits 2 with `login and writes need a session of your own: set HG_RUN (or --run) to your agent name`, and no browser opens. A named `--session` doesn't change that. Set `HG_RUN` once (Launch), or pass `--run <agent-name>` on the call. Read-only calls (`goto`, `snapshot`, `timer state`, …) run without it.
- `--session` stays optional. Use a second session for a second user or tab: owner in your run's default session, invitee with `--session member`.
- Calls on the same run and session wait for each other: a lock file sits next to the session. A call that waits over 60 s fails with `session busy: another hg call has held <run>.<session> …`. Calls on different runs or sessions never wait.
- **Global flags (`--url`, `--target`, `--run`, `--session`) go after the command name**, never first. `pnpm -s hg goto /team --session member` works. `pnpm -s hg --session member goto /team` fails with exit 2 and `unknown command "--session"`.

**Output.** A single step prints its result: `{"ok":true,"command":…,"url":…,"workspace":…,"customerWorkspace":…}`. A chain prints `{"ok":…,"steps":[…]}` and stops at the first failed step. A step that opened a browser dialog also reports `dialog: {type, message, accepted}`. A step failure exits 1, and a usage error exits 2 with `usage` in the JSON. The JSON masks secrets field by field: passwords typed this run, password-like field values, and known env secrets. pnpm echoes `$ tsx scripts/hg.ts <args>` to **stderr**, even with `-s`, and that echo includes every `--value` unmasked. Never pass a secret as an argument.

In the Guard column, **mutating** steps need `HG_RUN` and are refused on :3200 and in customer workspaces. `login` is read-only but also needs `HG_RUN`.

| Command | What it does | Guard |
|---|---|---|
| `pnpm -s hg doctor` | target, health and persona-password check. Runs alone | read-only, no run name needed |
| `pnpm -s hg login <persona\|email>` · `login --email <email>` | clears cookies, then logs in with `PERSONA_PASSWORD`. `<persona>` is a persona file name from `docs/personas.md` (`freelancer`, `agency-owner`) or an email's local part (`security-a`) | read-only, **needs `HG_RUN`** |
| `pnpm -s hg goto <path>` | opens a path on the target, such as `/clients` or `"/clients?status=archived"`. Full URLs and paths with `//`, `\` or `.`/`..` segments (plain or percent-encoded) exit 2 | read-only |
| `pnpm -s hg reload` | reloads the current page | read-only |
| `pnpm -s hg click --role <role> --name "<name>"` · `--label "<label>"` · `--text "<text>"` | clicks the one visible element with that ARIA role and exact name, that exact label, or that exact text. A link to another origin is refused | read-only for `--role link`, `--role tab` and shell controls, else mutating |
| `pnpm -s hg fill --label "<label>" --value "<text>" [--submit]` (or `--role <role> --name "<name>"`) | fills the one visible field. `--submit` presses Enter | mutating, with or without `--submit` |
| `pnpm -s hg select --label "<label>" --option "<value or label>" [--submit]` (or `--role <role> --name "<name>"`) | picks an option in a native `<select>`. `--submit` submits its form | mutating, with or without `--submit` |
| `pnpm -s hg confirm` · `dismiss` | answers the browser dialog that the step before it opened. Chain it: `click … --then confirm`. A dialog nobody answers is dismissed and reported | read-only |
| `pnpm -s hg snapshot --aria [--path <file>]` | the page's accessibility tree as YAML. Without `--path` it goes in the JSON's `aria` field. With `--path` it's written to the file, and the JSON reports `path` and `lines` | read-only |
| `pnpm -s hg screenshot --path <file>` | a full-page PNG | read-only |
| `pnpm -s hg timer start [--description "<d>"]` · `timer stop` · `timer state` | goes to `/tracker` and drives the `Timer` region. Reports `running`, `description` and `elapsed` | start and stop: mutating |

Example: sign up a fresh owner on a preview, in one call. The `Create account` step can still report `/signup`, because the redirect lands after the step. A following call, such as `pnpm -s hg snapshot --aria`, reports `/tracker`.

```bash
export HG_RUN=builder-clk33                                  # your agent name: the Create account click is a write
R=$(date +%s); PW=$(openssl rand -base64 12 | tr -d '/+=')   # throwaway, not PERSONA_PASSWORD
pnpm -s hg goto /signup \
  --then fill --label "Your name" --value "Verify Owner" \
  --then fill --label "Email" --value "verify+$R@sandbox.hourglass.test" \
  --then fill --label "Password" --value "$PW" \
  --then fill --label "Workspace name" --value "Verify $R" \
  --then click --role button --name "Create account"
```

Driving rules:

- Address elements by role and exact accessible name, by exact label, or by exact text. The feature files list the real names. Never use CSS selectors, coordinates or tab order. A step fails with `no visible <what>` after waiting 5 s, or with `N visible elements match …` when the target isn't unique.
- Quote any `goto` path that contains `?`. Unquoted, zsh treats it as a glob and stops with `no matches found`.
- **Timing.** `click`, `fill`, `select`, `goto` and `reload` all wait 300 ms and then for the network to go quiet (`257c5e2`). So the result shows up in the same call: a server action's redirect, a new invite link, a duplicate-name alert, a typed search's filtered list (250 ms debounce), and the list after a status `select`. A same-call snapshot that lacks the expected state is inconclusive. Repeat the check in a fresh call before you report a failure.
- `hg` stays on the target's origin. Requests, redirect hops and WebSockets to other origins are blocked and listed under the step's `blocked`, a `click` on an off-origin link fails with `refusing to follow a link off the target: <href>`, and a step that leaves the origin fails with `left the target origin`.
- Next.js puts a route announcer on every page: an element with `role=alert` that holds the page title, such as `Clients · Hourglass`. A form error is a second `alert`. Find the error by its text in the snapshot, never as "the alert".
- When a feature file says a step isn't drivable, report it as not driven. Don't swap in a different path.

## Evidence

Save evidence under `docs/pr-shots/verify/<feature>/`. `<feature>` is the feature file's name (`auth`, `timer`, `catalog`, `tags`, `team-roles`). Name each file after the sub-feature ID and the step. Capture right after the action, in the same call:

```bash
D=docs/pr-shots/verify/catalog       # HG_RUN is set (Launch): Add is a write
pnpm -s hg goto /clients \
  --then fill --label "New client name" --value "Verify Client $R" \
  --then click --role button --name "Add" \
  --then screenshot --path $D/catalog-client-add-after.png \
  --then snapshot --aria --path $D/catalog-client-add-after.aria.yml
# persistence: a fresh call reopens the same page
pnpm -s hg reload --then screenshot --path $D/catalog-client-add-reloaded.png --then snapshot --aria --path $D/catalog-client-add-reloaded.aria.yml
```

Proof standards:

- Drive the real user path: the same buttons and fields a user would use. Don't call server actions, internal setters or test-only endpoints.
- Capture the action and the resulting state, not only the final screen. For a mutation, take one capture before and one after.
- Prove persistence from a second view: a fresh call, or `reload`. A toast alone proves nothing.
- Each capture shows the app identity: the Hourglass top bar with the workspace name.
- Scrub secrets before you commit. ARIA snapshots and screenshots of `/team` contain live invite links. Run `sed -i '' -E 's#/invite/[A-Za-z0-9_-]+#/invite/<token>#g' <file>.aria.yml`, and don't commit a screenshot that shows a link.
- Record a run log next to the captures, `docs/pr-shots/verify/<feature>/RUN.md`. It holds the target, the `doctor` JSON, the date, and for each step the sub-feature ID, the command, its JSON output and the files it produced. Leave secrets out.
- Report a step you could not drive as **not verified**, with the command you tried and the precondition that was missing. Never report it as verified through a different path.

## Cleanup

Stop only what you started. Never kill by process name or port.

```bash
pnpm run pipeline preview --stop     # stops this worktree's preview for the current branch, drops its database, frees the port
pnpm pipeline status          # your preview's port no longer answers
rm -f .ai-setup/runs/hg/"$HG_RUN".json .ai-setup/runs/hg/"$HG_RUN".*.json   # your run's hg sessions, in your worktree only
ls docs/pr-shots/verify/*/    # the evidence is still there
```

- Run `pnpm run pipeline preview --stop` before you finish or hand off a ticket. Running it twice is safe: with nothing left it says so and exits 0. Pass the branch (`--stop <branch>`) if you switched branches after you started the preview.
- Never use `kill` or `pkill` on a preview. `--stop` checks each process's start time and command line against `ps` before it signals, so it cannot hit an unrelated process that reused a pid.
- `--stop` refuses (exit 1) a preview the owner started in their own terminal, and a pidfile recorded for another worktree. Leave those alone; the owner stops theirs with Ctrl-C. It also exits 1 when it cannot verify a pid, or when a database is still in use. Its message says which.
- `pnpm pipeline preview-stop` is the same command without the flag, for when `pnpm pipeline` rejects arguments.
- Data you created on :3100 stays. On :3200, `hg` creates only the login's session row. List what you created in `RUN.md`.
- **Ending a :3200 session.** Menu logout's POST is blocked on :3200, so don't log out there. Delete your run's session files with the `rm` above, which drops the browser's cookie. The server-side session row expires on its own.
- Delete only your own run's session files (`<run>.json` and `<run>.<session>.json`). Never touch another run's files or another worktree's `.ai-setup/runs/hg/`. Each call removes its own `.lock` file when it ends.
- Cleanup never deletes `docs/pr-shots/verify/`.

## Helpers

This skill ships no scripts of its own. It uses the project's commands:

- `pnpm hg <command>` (`scripts/hg.ts`, CLK-34): the driver, described under Drive. `docs/pr-shots/verify/{timer,tags}/RUN-hg-aa5a3b3.md` record the timer and tags journeys with the merged driver. `docs/pr-shots/verify/{auth,team-roles,catalog}/RUN-hg.md` and `docs/pr-shots/verify/{auth,catalog,tags}/RUN-hg-257c5e2.md` record runs with earlier builds of the driver, before it merged. Where they show a `fill` or `select` passing a customer-workspace guard, the merged driver now refuses it. On a build without it, drive with plain Playwright from a short script, following the same recipes, and say so in `RUN.md`. `auth/RUN.md` and `catalog/RUN.md` record a run done that way.
- `pnpm pipeline preview`: starts a throwaway instance (Launch). `pnpm run pipeline preview --stop [branch]` (or `pnpm pipeline preview-stop`) stops yours and drops its database (Cleanup).
- `pnpm pipeline status`: shows every environment's containers and health.

Keeping it true: when a route, label, flow or `hg` command changes, update the matching file in `features/` in the same PR. To review the whole map against the app, run pstack's `maintain-verification-skill`.
