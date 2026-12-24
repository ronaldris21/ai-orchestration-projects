# ai-setup

A Claude Code plugin that runs a small team of Claude agents on a git repository:

- **orchestrator** (your chat) hands out tickets and merges finished work
- **pm** turns complaints and your requests into tickets
- **architect** and **designer** plan risky work and UI
- **builders** implement one ticket each, in their own worktree
- **reviewer** and **qa** check work they did not write
- **client** agents use the app as customers and file complaints

Tickets are markdown files in the project, or Jira issues. The agents run commands, push branches and open and merge
pull requests under your logins. Read [what it can do on your machine](#what-this-plugin-can-do-on-your-machine)
before you install.

## What you need

To install the plugin:

- Claude Code, signed in. Run `claude update` first.
- `git` 2.38 or later, `bash`, `curl`.
- `jq` and `perl` (macOS has it). Without `jq` the safety hook refuses every read, search and shell command; without
  `perl`, every shell command.
- `node`, for the gate that stops heavy test runs on a busy machine.

To run the team on a project, also:

- Docker with Compose, Node and pnpm (the preflight check fails without them).
- `python3`.
- `gh`, signed in, if the project is on GitHub.
- [treehouse](https://github.com/kunchenguid/treehouse) at `~/.local/bin/treehouse`, for parallel builders.

Written and used on macOS. Desktop notifications are macOS only. Linux and Windows are untried.

## Install

No install, check, update or remove command on this page has been run on a clean machine yet; they were checked
against the Claude Code documentation and each marketplace's `marketplace.json` instead.

Pick a scope for each plugin:

- **user**: on for you, in every repository on this machine.
- **project**: on for everyone working in one repository. It is recorded in that repository's `.claude/settings.json`,
  which you commit. Run these commands inside the repository. **Each clone installs once**: the committed file turns a
  plugin on but does not download it.

### 1. ai-setup

User scope:

```bash
claude plugin marketplace add ronaldris21/ai-orchestration-projects
claude plugin install ai-setup@ai-setup
```

Project scope:

```bash
claude plugin marketplace add ronaldris21/ai-orchestration-projects --scope project
claude plugin install ai-setup@ai-setup --scope project
```

### 2. pstack (recommended)

[pstack](https://github.com/cursor/plugins) by Lauren Tan, MIT licence. It is not part of ai-setup. The agents follow
its playbooks and principles, for example `architect`, `tdd`, `blast-radius` and `interrogate`.

User scope:

```bash
claude plugin marketplace add cursor/plugins
claude plugin install pstack@cursor-plugins
```

Project scope:

```bash
claude plugin marketplace add cursor/plugins --scope project
claude plugin install pstack@cursor-plugins --scope project
```

### 3. ravn-core (recommended)

[ravn-core](https://github.com/ravnhq/ravn-core) by Ravn, MIT licence. It is not part of ai-setup. Some of its skills
adapt other authors' work and carry their own `LICENSE.txt`, including `web-qa` under Apache-2.0. The agents use it for
code review (`review-and-simplify`), web QA (`web-qa`), tracing code (`how`), and pausing and resuming work
(`pause-safely`, `session-pickup`).

User scope:

```bash
claude plugin marketplace add ravnhq/ravn-core
claude plugin install ravn-core@ravn
```

Project scope:

```bash
claude plugin marketplace add ravnhq/ravn-core --scope project
claude plugin install ravn-core@ravn --scope project
```

pstack and ravn-core bring their own code, and ravn-core adds hooks. Read both before you install.

### Without pstack or ravn-core

ai-setup loads without them, and its hooks still run. The agents name their skills, so those steps have no
instructions. One gate depends on ravn-core: `gh pr ready` on a large or high-risk ticket branch is denied until the
ticket records a `review-and-simplify` result. Running the team without either plugin is untried.

`plugin.json` declares no `dependencies` on purpose. A missing or disabled dependency stops the whole plugin from
loading, and the safety hook `ai-guard` would go with it.

## Check that it worked

1. `claude plugin list` shows `ai-setup@ai-setup` as enabled, with its version.
2. `claude plugin details ai-setup@ai-setup` lists its skills, agents and hooks.
3. Test the safety hook. In an empty folder run `echo hello > .env.check`, start `claude` there and ask it to read the
   file. The refusal starts with `ai-guard:`.

If something is missing, start a new session, then look at the **Errors** tab in `/plugin`.

## First use

In the repository you want the team to work on, run `/ai-setup:kickoff projects/<name>` in a Claude Code session.

| Command | Does |
|---|---|
| `/ai-setup:kickoff` | Preflight, copy templates, set up environments and the pipeline, write the first tickets |
| `/ai-setup:clone-map` | Reference product to feature map, screenshots and ordered tickets |
| `/ai-setup:orchestrate` | Run the team loop from this chat |
| `/ai-setup:retro` | Turn the day's repeated problems into fixes |

Every agent reads [`rules/TEAM.md`](rules/TEAM.md) first. Customer personas are in [`personas/`](personas/); a project
can add its own in `.ai-setup/personas/`.

## Update

Third-party marketplaces do not update by themselves unless you turn auto-update on (`/plugin`, **Marketplaces** tab).

```bash
claude plugin marketplace update ai-setup
claude plugin update ai-setup@ai-setup                  # user scope
claude plugin update ai-setup@ai-setup --scope project  # project scope, in each clone
```

Then start a new session or run `/reload-plugins`. For the others, use `cursor-plugins` with `pstack@cursor-plugins`,
and `ravn` with `ravn-core@ravn`.

## Remove

```bash
claude plugin uninstall ai-setup@ai-setup                  # user scope
claude plugin uninstall ai-setup@ai-setup --scope project  # project scope; changes the shared .claude/settings.json
claude plugin marketplace remove ai-setup                  # every scope, and uninstalls its plugins
```

To turn the plugin off without removing it, see [Turn it off](#turn-it-off).
For the others, the names are `pstack@cursor-plugins` (marketplace `cursor-plugins`) and `ravn-core@ravn`
(marketplace `ravn`).

Removing the plugin leaves `~/.local/state/ai-setup/`, and in each project `.ai-setup/`, `human-required/` and the
`.gitignore` lines. Delete them yourself if you want them gone.

## What this plugin can do on your machine

Hooks run as your user, without asking.

### Hooks

`ai-guard` and `ai-ticket-guard` run **in every repository** where the plugin is enabled. The other three act only in
ai-setup projects (a `.ai-setup/config.json`).

| Hook | Runs | What it does |
|---|---|---|
| PreToolUse (Read, Grep, Glob, Bash, Edit, Write, NotebookEdit, Skill) | `bin/ai-guard`, every repository | [Refuses some tool calls](#what-ai-guard-refuses) |
| PreToolUse (Write) | `bin/ai-ticket-guard`, every repository | Refuses a new file in a `tickets/` folder whose ticket ID is already taken |
| SessionStart | `bin/ai-session-start` | Tells the agent where the rules and tickets are, sets `AI_SETUP_*` variables, warns when the installed plugin is older than the checkout's `ai-setup`, and adds the test-load gate to `NODE_OPTIONS`. The gate refuses heavy test runs and `next build` while a full CI runs, and test runs while the machine is over its load threshold. `bin/ai-load-gate --wait` waits for both |
| Stop | `bin/ai-stop-gate` | On a `t/` branch with changes, **runs the `stopGate` shell command from the project's `.ai-setup/config.json`**. Only open repositories you trust. Blocks up to 3 times on failure, and skips the run while a full CI runs or the machine is over its load threshold |
| Notification | `bin/ai-notify-hook` | macOS notification when an agent waits on a prompt, and a push through ntfy.sh if a topic is set |

### What `ai-guard` refuses

All of this applies **in every repository**, with or without ai-setup. A refusal starts with `ai-guard:` or
`ai-review-gate:`. The hook reads the command's text, so a command that only quotes one of these can be refused too.
It is not a sandbox: it stops common mistakes, not a determined command.

It fails closed: a call is refused when checking it takes over 45 seconds, when the hook can't read it, or when a shell
command is over 64 KB. If the hook itself is cut off or can't start, `onFailure: "block"` in `hooks.json` refuses the
call from Claude Code 2.1.295 on; an older version ignores that field and lets the call through.

Secrets. A **settings file** is any file whose name starts with `.env` or ends in `.env`, in upper or lower case, such
as `.env`, `.env.production.local`, `.env~`, `prod.env` or `.envrc`. Only `.env.example`, `.env.sample`,
`.env.template` and `.envrc.md` are not; in a command, `process.env`, `import.meta.env`, `bun.env` and `deno.env` are
code. `.envrc` counts because direnv files usually hold `export TOKEN=...`; load it with `. ./.envrc`.

Refused:

- Read, Grep or Glob of a settings file (a path, a Glob pattern or a Grep `glob`), or of a link to one (a path).
- A shell command that gives one, or a wildcard that takes one in (`.e*`), to one of these programs:
  `cat` `head` `tail` `less` `more` `bat` `grep` `egrep` `fgrep` `rg` `awk` `gawk` `sed` `cut` `sort` `strings` `xxd`
  `od` `base64` `diff` `scp` `curl` `nl` `open` `code` `tac` `tar` `zip` `gzip` `jq` `yq` `dd` `paste` `split` `fold`
  `rev` `uniq` `tr` `hexdump` `vim` `vi` `nano` `wget` `sftp`; `git show`, `diff`, `add`, `cat-file`, `grep`, `blame`
  and `archive`; `gh gist create`, `gh release upload` and the file of `gh`'s `-F`, `--body-file` or `--notes-file`.
  **Only the listed programs count.** The name may be written there, or be a value the same command gives a variable.
- Copying, moving or linking one with `cp`, `mv`, `ln`, `rsync` or `install`: run that line in your own terminal.
- `< file` from a settings file.
- `docker compose config`.

Loading a file (`. <file>`, `--env-file`), listing or removing it and writing to it stay allowed. A search pattern, a
`sed`, `awk` or `jq` program and a commit message are text. To search for `.env` itself, escape the dot (`\.env`) and
name a source folder: `grep -rn ".env" .` is refused because it can print a settings file.

**This list isn't complete. The hook is a safety net, not a wall:** do not rely on it as your only protection for
secrets.

Node settings, which protect the test-load gate and are refused even where the gate is not installed:

- Setting `NODE_OPTIONS` without keeping its value. `NODE_OPTIONS=--max-old-space-size=4096 npm run build` is refused;
  `NODE_OPTIONS="$NODE_OPTIONS --max-old-space-size=4096" npm run build` is allowed.
- `unset NODE_OPTIONS`, `env -i`, `env -u NODE_OPTIONS` and `exec -a`.
- The `--node-options` flag and `npm_config_node_options`.
- Inline code (`node -e`, and the same for `tsx`, `bun` or `deno`) that starts Vitest through its API.
- Writing to `~/.local/state/ai-setup/load-gate/`, or running a command on `~/.local/state/ai-setup/` that could change
  it, `cd` included.

Worktrees:

- `git worktree add`, in a repository that uses [treehouse](https://github.com/kunchenguid/treehouse) for its worktrees.

GitHub CLI:

- `gh pr merge` when the hook cannot find the PR's head commit: the PR is a variable (`gh pr merge "$PR"`), or `gh` is
  missing, not signed in or finds no PR, or the command names more than one. `--match-head-commit <full sha>` avoids the lookup.
- More than four `gh pr merge` in one command, or one with an unclosed `$(`.
- `gh pr ready` without a PR written out (bare, or `gh pr ready "$PR"`), or when `gh` cannot find it. `--undo` is
  allowed.
- `gh pr ready` for **any branch named `t/<ID>-...`**, such as `t/ABC-1-fix`, in a repository without ai-setup.
- `gh pr edit` without a PR number, including by branch name.
- `--body-file` on `gh pr edit` when the PR is a variable or `gh` cannot find it.
- `--body-file` on `gh pr create` or `gh pr edit` for a `t/<ID>-...` branch, when the file's path lacks the ID.
- `gh api` calls that use `markPullRequestReadyForReview`.

In ai-setup repositories, `gh pr ready` and `gh pr merge` also need what [`rules/TEAM.md`](rules/TEAM.md) asks for, such
as a green CI record.

### Turn it off

If a hook gets in your way, turn the whole plugin off; there is no switch for one hook. Then start a new session.

```bash
claude plugin disable ai-setup@ai-setup --scope local  # this repository, only for you
claude plugin disable ai-setup@ai-setup --scope user   # the install for your user
```

`claude plugin enable` with the same arguments turns it back on.

### Network

- **GitHub**, through `git` and `gh`. The `gh pr ready` and `gh pr merge` gates fetch and look up the PR. Agents and
  `bin/` scripts push branches, and open and merge PRs.
- **Jira**, only if the project uses it. `bin/jira` reads `.env.jira` and sends ticket data to your Jira site.
- **ntfy.sh**, only if `ntfyTopic` is set. It sends a short title and message.
- **Claude**. Agents use your plan or API credit. `bin/ai-dispatch` starts extra headless `claude` sessions, with the
  `permissionMode` from the project config (default `acceptEdits`).

### Files it writes

- `~/.local/state/ai-setup/load-gate/` (or under `$XDG_STATE_HOME`): a copy of the test-load gate and its log.
- Claude Code's session environment file: the variables above.
- In the project: `.ai-setup/` (tickets, complaints, run logs, state) and `human-required/`. The hooks create these
  folders.
- `/ai-setup:kickoff` adds `CLAUDE.md`, `.ai-setup/config.json`, `.worktreeinclude`, `.gitignore` lines and
  `.claude/rules/` files, and changes `.claude/settings.json` by installing plugins at project scope.
- Builders create git worktrees, commits and branches.

`templates/claude-settings.json` is an example and is not applied for you. If you copy it, `pnpm`, `git push`, `gh api`
and other commands run without a permission prompt.

## Phone notifications

Install the ntfy app, subscribe to a topic name that is hard to guess, and put it in `.ai-setup/config.json` as
`ntfyTopic`. Anyone who knows the name can read the messages.

## Layout

```
.claude-plugin/   plugin.json (the marketplace file is at the repository root)
agents/           architect, builder, client, designer, pm, qa, reviewer
skills/           kickoff, orchestrate, clone-map, retro
hooks/hooks.json  SessionStart, PreToolUse, Stop, Notification
bin/ lib/         the scripts the hooks and agents run
rules/            TEAM.md, TICKETS.md, COMPLAINTS.md
personas/         default customer personas
templates/        files that kickoff copies, and examples
tests/            case scripts for bin/
research/         sources this setup is based on
LEARNINGS.md      what each retro changed and why
```

MIT licence: [LICENSE](LICENSE).
