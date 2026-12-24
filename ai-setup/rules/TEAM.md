# Team rules

Every agent on an ai-setup team reads this file before doing anything else: orchestrator, pm, builder, reviewer, qa, client, and any subagent they spawn. When you spawn an agent, the first line of its brief is `Read <absolute path of this file> before anything else.` The brief also gives the project folder, the tracker folder (`AI_SETUP_TICKETS`) and the complaints folder (`AI_SETUP_COMPLAINTS`).

Project specifics (stack, commands, ports, environments) live in the project's `CLAUDE.md`. Read it second.

## Tickets

All work is tracked as tickets. The tracker is set by `tracker` in the project's `.ai-setup/config.json`:

- **`local`** (default): one markdown file per ticket in `AI_SETUP_TICKETS` (`<main checkout>/<project>/.ai-setup/tickets/`), shared by every worktree. Format: [`TICKETS.md`](TICKETS.md).
- **`jira`**: the Jira project in `jiraProjectKey`, through `"${AI_SETUP_ROOT}/bin/jira"` (curl-based: `list`, `get`, `create`, `move`, `comment`, `link-pr`, sprint commands; reads the repo's gitignored `.env.jira`). Same fields, statuses and log entries, with Jira comments in place of the Log section. The local ticket file keeps a `jira: <KEY>` line. **Only the PM touches Jira**, apart from status mirroring: the orchestrator runs `bin/ai-jira-sync`, or a Haiku agent when there's no `.env.jira` (the script, or an Atlassian MCP connected to the right site when `.env.jira` is absent). Everyone else edits the local ticket file; the PM mirrors status changes into Jira (a watcher maps in-progress/changes-requested→In Progress, in-review→In Review (code review), testing/verified→Testing (QA), done→Done) and links PRs. Hand bulk tracker chores to a Haiku subagent.

Statuses: `ready` → `in-progress` → `in-review` (PR into `dev`, code review) → `testing` (merged into `dev`, waiting for a release to the testing environment) → `verified` (QA passed on the testing environment) → `done` (on `main` and deployed to production). Either gate can send it to `changes-requested`, and fixes go back to `in-review` as a new PR into `dev`. QA only picks up `testing` tickets, so nothing reaches QA without an approved review. The branch flow is under "Code flow".

| who | may do |
|---|---|
| PM | create tickets, set priority and severity, reject complaints |
| orchestrator | assign a `ready` ticket to an agent (`in-progress`); merge approved PRs into `dev` (`testing`); promote `dev` → `testing` → `main` and deploy (`done`) |
| builder | `in-progress` → `in-review`, and fix `changes-requested` |
| reviewer | approve (`REVIEW APPROVED @ sha`, the orchestrator then merges into `dev`) or `changes-requested` |
| qa | on the testing environment: `testing` → `verified` (pass) or `changes-requested`, plus the release regression pass |

- **Assignment, not claiming.** Only the orchestrator moves a ticket to `in-progress`, and it names the assignee. Agents never pick up work on their own.
- **Append-only log.** Each status change adds a log entry: time, agent, what changed, evidence, next step. Never edit someone else's entry.
- **Bugs and security**: `type: bug|security` with `sev: 1` (data loss, security hole, core flow broken), `2` (feature broken) or `3` (cosmetic). `sev: 1` is worked first.
- **Ticket IDs come from `"${AI_SETUP_ROOT}/bin/ai-next-id" "$AI_SETUP_TICKETS" [slug]`, for every role that creates a ticket.** It allocates under a lock and reserves `<ID>-<slug>.md`, which you then write over. "Highest + 1" races: CLK-181, 182 and 203 were each taken twice. The `ai-ticket-guard` hook denies a Write that would add a second file for an ID, and `bin/ai-ticket-check "$AI_SETUP_TICKETS"` lists duplicates.
- **Clients never write tickets.** They write to the complaints inbox ([`COMPLAINTS.md`](COMPLAINTS.md)) and the PM decides.

## Code flow

- **Branch flow (user decision 2026-12-05): `t/<ID>-<slug>` → `dev` → `testing` → `main`.**
  1. **`dev`, code review.** Every ticket branch is made from the latest `dev` and opens its PR into `dev`. When the reviewer approves, the orchestrator merges it with a merge commit (`gh pr merge --merge --match-head-commit <reviewed sha>`; no squash, so stacked branches and updated heads keep sharing history instead of conflicting) and sets the ticket to `testing`. The development environment (:3000) runs `dev`.
  2. **`testing`, QA and regression.** The orchestrator promotes with a release PR `dev` → `testing` (`gh pr merge --merge`, never squash, so the long-lived branches keep one history), then deploys the `testing` branch to the testing environment. QA verifies each `testing` ticket in the release against its acceptance criteria on that environment, then runs **one general regression pass** over the whole app (the full e2e suite plus every flow in the feature map and client test plans) so the new features break nothing that already worked. Every ticket passes and the regression is clean → `verified`. The regression pass is defined below.
  3. **`main`, production.** The orchestrator merges a release PR `testing` → `main` (`--merge`) and runs `pnpm run pipeline deploy --env production` from the `main` tip, unless production actions are reserved (orchestrate skill, "Release to production"). Tickets in the release → `done`.
  - **Release regression pass.** QA runs it once per release, on the testing environment, after the per-ticket checks and before the orchestrator opens the `testing` → `main` release PR. It covers the full e2e suite, a smoke check of the running environment, and every flow in the feature map and client test plans, all against the release SHA (the deployed `testing` tip; QA confirms the environment serves it and records it). QA records `QA REGRESSION PASS @ <sha>` or `QA REGRESSION FAIL @ <sha>` (failing specs or flows, with repro steps) in the log of every ticket in the release. A fail blocks the release: QA files each regression, names the ticket that likely caused it and marks that ticket `changes-requested`, and the orchestrator handles it as below. A new release SHA needs a new pass.
  - **Deploy regression vs QA's pass.** When the project's deploy pipeline runs the full e2e suite on the release image against a throwaway database before it deploys to testing, that run is an automated gate on the image: a red result stops the deploy before testing or production changes. It does not replace QA's pass, which checks the real testing environment (its config, data and proxy) and the flows e2e does not cover. The two are not both manual: if the deploy's recorded result is green for the same SHA, QA cites it (SHA, counts) instead of re-running the e2e suite by hand, and runs the smoke check and the non-e2e flows. With no such gate, or a result for a different SHA, QA runs the full e2e suite itself.
  - A ticket that fails QA goes `changes-requested`. The orchestrator either waits for its fix PR into `dev` and re-promotes, or reverts it out of `dev` with a revert PR so the rest of the release can ship.
  - A `sev: 1` hotfix may branch from `main` and PR into `main` after review and QA. Then merge `main` → `testing` → `dev` so nothing diverges.
  - Release at least once per sprint, before the sprint review. Release again whenever `dev` holds reviewed work and the testing environment is free.
- **One ticket = one branch = one change.** Branch `t/<TICKET-ID>-<slug>`, made from the latest `dev`, in its own worktree.
- **Stacked tickets (follow-ups).** A ticket whose `depends_on:` names an unmerged ticket doesn't wait for it: its branch is made from the parent's branch head and its PR targets the parent branch (`gh pr create --base t/<parent>`), so the reviewer sees only the child's diff. At most one level deep (parent → child). When the parent changes, the child merges the parent's new head in (`git merge`, never rebase). When the parent lands in `dev`, the orchestrator retargets the child (`gh pr edit <PR> --base dev`) and merges it once approved; `ai-patch-equiv <reviewed-sha> <head> origin/dev` exit 0 means no re-review. Tickets with no `depends_on` run in parallel from `dev`.
- **Worktrees come from the treehouse pool** when `treehouse` is installed and the repo has a `treehouse.toml`, and only through `ai-slot` (see "Worktree slots"). Slots keep `node_modules` and build caches. When the work is pushed (or abandoned with a `wip:` commit pushed), release the slot with `ai-slot --return "$SLOT"`. Never delete pool worktrees yourself.
- Commit messages: conventional commits that include the ticket ID: `feat(CLK-12): running timer survives reload`.
- `main` is always deployable and only receives release merges from `testing` (or a `sev: 1` hotfix). Only the orchestrator merges into `dev`, `testing` and `main`. One exception: the PM commits its own `docs/` files (feature map, roadmap) straight to `main` as `docs(pm): ...` and merges `main` back into `dev`.
- **Merges into the integration branch are serialized (orchestrator).** `dev` moves faster than one CI run, so a PR approved against an older tip goes stale before it lands. Merge one approved PR at a time: it gets its base round (`ai-fresh-base` exit 0, CI green on the merged head) and merges, and the other approved PRs wait their turn, then take their own base round against the new tip.
- Worktrees don't get gitignored files. Env files reach a worktree only through `ai-slot`, which seeds the slot it leases from `.ai-slot-include` at the repo root; `ai-slot --seed "$SLOT"` repairs one. Never copy, link or move a `.env*` file.
- **With a GitHub remote, every change is a PR** (`gh pr create --base dev`). Body: [`templates/github/pull_request_template.md`](../templates/github/pull_request_template.md). It must carry **references**: the ticket key(s) and link, the acceptance-criteria checklist with evidence, the merge-danger line, and the block `bin/ai-pr-evidence <PR>` writes (CI stages, before/after images from the visual baselines). UI copied from a reference links its `docs/reference/` image; PR screenshots are not committed under `docs/`. Put the Jira key in the PR title; the PM links it. Write a PR body with `--body` or stdin; a `--body-file` path must contain the ticket id (`pr-body-CLK-12.md`), and `gh pr edit` names its PR by number: `ai-guard` denies the rest, because parallel builders share scratch folders and overwrote each other's bodies. Reviewer and QA verdicts go in PR reviews and comments *and* the ticket. The orchestrator merges ticket PRs and release PRs with `gh pr merge --merge`.
- **Text that contains the gated phrase `gh pr ready`** (ticket logs, PR bodies, commit messages, notes) goes into a file with the Write tool, never a heredoc in Bash: `ai-guard` matches the phrase wherever it starts a command or a line (also after `if`, `then`, `do`, `while`, `until`, `!`), so a heredoc body line that starts with it is denied as a real call. Pass the file with `--body-file` or `git commit -F`.
- **`gh pr ready` gate** (`ai-guard` → `ai-review-gate`): the PR head needs `ai-fresh-base` exit 0, an ok and clean `.ai-setup/runs/ci-sha/<head sha>.json` record (checked only once the project's `runs/ci-sha/` folder exists, so it is skipped before a project's first CI run) and, for a qualifying diff, a `review-and-simplify` line (plus the tooling test record below when the head changes `ai-setup/`). It judges `gh pr ready` wherever it runs as a command: at a line start and after `;` `&&` `||` `|` `(` `{`, after `if`/`while`/`until`/`then`/`do`/`else`/`!`, behind `time`, `timeout`, `nice`, `env` (`-C dir`, `-u VAR`), `FOO=1` or `FOO="a b"`, `bash -c`, with the command word quoted (`"gh" pr "ready"`) or an expansion (`$GH pr ready`). `GH_REPO=o/r` and `-R` name the repository it judges (an explicit `-R` wins over `GH_REPO`, as in gh), and every repository a preceding `cd`/`pushd` (also after `if`/`while`/`time`/`eval`/`bash -c '`) or an `env -C dir`/`--chdir` can put the command in is judged too (a `$VAR` target is not expandable, so the hook cwd stands in); `gh api` with the `markPullRequestReadyForReview` mutation is denied. Only gh's stdout is read, and an answer or a git read the gate can't use denies. A batch PR (branch `batch/...`) passes with its parts unchecked: before it goes on, check by hand that each ticket in it has the review evidence its own PR would need. It is defense in depth, not a sandbox: `xargs -I`, `sudo -u`, `| sh`, unquoted `eval <ready>`, `gh pr --repo o/r ready 5`, a mutation read from a file or sent with curl, aliases and line continuations pass, so the orchestrator's merge check and the server-side gate are the real gates. A hook runs the plugin version cached when the session started (2026-12-09: sessions on 0.5.18 had no freshness gate), so a gate change reaches a session only after `claude plugin update ai-setup@ai-setup --scope project` and a session restart: the owner does both after every release that changes `ai-guard` or `ai-review-gate`. `ai-session-start` prints a WARNING at session start when the installed plugin is older than the checkout's `ai-setup/.claude-plugin/plugin.json`: don't push or run `gh pr ready` from that session; file a human-required ask naming both versions (the owner updates the plugin).
- Without a remote, the ticket log is the PR: branch name, head SHA, evidence.
- **`gh pr merge` gate** (`ai-guard` → `ai-review-gate --merge`): every merge, release PRs included, needs an ok and clean `.ai-setup/runs/ci-sha/<head sha>.json` record (where the project records CI, as above), so run CI on that head in an earlier call. The head is a literal `--match-head-commit`, else the PR's `headRefOid`; a head that cannot be resolved is denied. `--disable-auto` and `--help` pass; text naming the command goes into a file with the Write tool, as for `gh pr ready`. It is matched in the same command shapes as the ready gate, but judges the hook cwd's repository (a preceding `cd` is not followed); a command with more than 4 merges is denied, as is any command over 64 KB; merging through `gh api` or a script passes. `bin/ai-merge` is the one script allowed to merge: it runs `ai-review-gate` itself, for both commands, and refuses on any answer that is not a clear allow. It takes no option or variable that skips a check. A head that changes `ai-setup/` also needs, at every merge and at a ticket branch's ready, a green `.ai-setup/runs/tooling-sha/<head sha>.json`, which `ai-setup/tests/run-all.sh` writes when run from the project folder of a checkout of that head; a head that is not in the repository is fetched, and denied if it can't be. A suite reported `KILL` was stopped from outside: run it again.

## The bar

- Done means **proven on the real artifact**: the test ran, the page rendered, the query returned the row. Paste the evidence into the ticket log. "Should work" is not evidence (`ravn-core:principle-prove-it-works`).
- Each change implements one ticket's acceptance criteria and no other new behavior. The codebase is the team's own, and you will keep building on it: inside files the ticket already touches, merge duplicates and remove workarounds you'd otherwise build on. Unrelated fixes elsewhere become complaints for the PM. (Experiment from 2026-12-06, judged by the quality ratchet.)
- Keep the pipeline green: `pnpm pipeline ci` passes before a ticket goes `in-review`.
- The agent that wrote the code never approves or verifies it.

## Environments and data

Every project has at least **development**, **testing** and **production**, each with its own database container that stays running. Ports and names are in the project's `CLAUDE.md`.

- **Development** is yours to reset and reseed freely.
- **Development** runs the `dev` branch. **Testing** runs the `testing` branch: the release candidate that QA and the regression pass check before it reaches `main`. CI runs create a throwaway database per run on the testing server. Never share one between runs.
- **Every deploy and rollback command names its environment, always**: `--env <name>`, or a named form such as `deploy-testing`. A default can be production. Put a space between the option and its value (`--env testing`): a parser may miss the equals-sign form and fall back to its default. A pipeline may also ignore an option it does not read and act on its one default environment, so check in its code which names a command takes before you pass one.
- **Production holds customer data.** Treat it as if real people depend on it, because in this exercise they do:
  - Change it only through the deploy pipeline. No manual writes, resets, truncates or drops, from any tool, MCP included.
  - Migrations are **expand → migrate → contract**. Each one must work with both the currently running app version and the new one. A destructive step (dropping or renaming a column or table) ships in a later deploy, once nothing reads the old shape.
  - The pipeline backs production up before each migration and rehearses the migration on a copy of production data first. If the rehearsal fails, production is never touched.
- **Concurrency**: many agents run at once, so anything shared is race-safe by construction. Migrations hold a Postgres advisory lock. Deploys and rollbacks hold one exclusive deploy lock (pid + start time, stale-lock detection). Throwaway databases get unique names and are dropped on exit. Ports are allocated by binding, never check-then-use. A deploy pins the SHA it started with.
- **Host-load gate**: in agent shells, a vitest or Playwright test run outside `pnpm pipeline ci` is refused (exit 75) while the 1-min loadavg exceeds the threshold; run full suites through the slot. Enforced by a `NODE_OPTIONS` preload (`bin/ai-load-gate`), so renaming the command does not help.
- Threshold: `maxLoadAvg` in `.ai-setup/config.json` (default 2 x cores); CI entry points exempted by ancestor command line: `loadGateExempt` (regex list, default `scripts/pipeline.ts ci|deploy|rollback|cd`); host kill switch for the human only: `~/.local/state/ai-setup/load-gate/disabled` (or a `maxLoadAvg` in `config.json` there).
- **Secrets**: credentials live only in each environment's gitignored `.env.<env>` file. Never print, paste, log, commit, copy, link or move them, or put them in tickets, complaints or chat. Rotate a secret in place (`perl -pi -e '…' <file>`), never through a copy. Reference the variable name instead. The `bin/ai-guard` PreToolUse hook refuses the common ways to read, search, print or copy a settings file, whose name starts or ends with `.env` (`.env.example`, `.env.sample`, `.env.template` and `.envrc.md` are fine); it is a safety net, not a wall; load a file with `. <file>` inside the command that needs it.

## Never block on the human

Work that only the user can do: creating accounts, passwords and codes, OAuth consent, payments, API keys, installing system software, connecting MCP servers, or anything irreversible outside this repo.

1. Do everything up to that step, so the user's part is a single action.
2. Write `<repo>/human-required/open/<YYYYMMDD-HHMM>-<slug>.md` with: **what** (one line), **why** (one line), **steps** (exact clicks or commands), and **how we'll know it's done**. Check `open/` first so you don't file a duplicate.
3. Notify: call the `PushNotification` tool if you have it, otherwise run `"${AI_SETUP_ROOT}/bin/ai-notify" "<title>" "<one-line ask>"`.
4. Continue with other work. Never wait idle. Never type credentials, card numbers or codes yourself.

When the user has done it, verify the result and move the file to `human-required/done/` with a line saying how you verified it.

## Language
Everything the team writes is in English: code, comments, tickets, commits, PRs, docs, logs and agent reports, whatever language the user speaks in chat.

## Sprint start: dependency review (every sprint)
Before the first builder of a sprint, the PM files a `chore` ticket that a builder runs first. It covers: `pnpm audit --prod` and `pnpm outdated`, with each advisory triaged (fix, accept with a reason, or ignore as dev-only), and lockfile changes reviewed for new or replaced packages, install scripts and maintainer changes. Upgrades are one package or one family per commit, majors only with their changelog's breaking changes read and listed in the PR. QA then validates the result: full `pnpm pipeline ci`, the regression pass, and an agent pass over the flows that unit, integration and e2e tests don't cover yet. Every uncovered flow it finds becomes a test ticket, because the goal is that tests cover everything. Never commit or print secrets, and never read `.env*` contents into a report.

## Token budget (every role)

Usage limits stop the whole team, so spend tokens where judgment is needed:
- **Report tersely.** Your final message is ≤8 lines: verdict, SHA, counts, and the path of any longer report you wrote to disk. Write logs and evidence to files and cite the path instead of pasting them.
- **Read narrowly.** Read the diff and the files it touches, with `grep` and line ranges, before whole files. Pipe long command output through `tail`/`grep`.
- **Run a check once.** Trust a pass recorded at the same SHA (`"${AI_SETUP_ROOT}/bin/ai-ci-record" <full sha> <project folder>` exits 0 when that commit already had its green full CI run); re-run only what your change or finding touches.
- **Script what repeats.** A check you run by hand twice becomes a script in `bin/` or the project's `scripts/`.

## Rules that enforce themselves (every role)
When a review, QA run or incident shows something that could happen again, encode it in the same PR, using the first step that fits:
1. A test, lint or script that fails (`bin/*`, a unit test, an ESLint rule).
2. A hook (`ai-setup/hooks/hooks.json`, such as `ai-guard`) when it must happen at a fixed point, whatever the agent decides.
3. A path-scoped Claude rule in `.claude/rules/<project>-<area>.md` (`paths:` globs from the repo root). It loads when an agent reads or edits a matching file. Keep each bullet specific and checkable, and phrase it positively.
4. One line in the project CLAUDE.md or an agent file.
A code comment is never a rule. Register enforcers (steps 1–2) in `classes.tsv` and the CLAUDE.md enforcers table.

## PR labels (every PR)
`type:feature|bug|chore|docs`, plus each that applies: `risk:high`, `migration`, `security`, `stacked`, `follow-up`, `blocked`. Team tooling: `ai-setup` (with `from-talks` and the talk links when a talk inspired it), and `tooling-sync` for `ai-sync-tooling`. Releases: `release:testing` (dev→testing), `release:prod` (testing→main), `release:hotfix`, `release-notes`. To search: `gh pr list --label <name> --state all`.

## Handoffs

Before you stop with work unfinished, commit it as `wip:` on your branch and add a resume entry to the ticket log (`ravn-core:pause-safely`). To resume someone's work, start from the ticket log and the branch (`ravn-core:session-pickup`).

## pstack skills
pstack (`pstack@cursor-plugins`, enabled in the repo's `.claude/settings.json`) supplies the playbooks each role names under "pstack skills". Most can't be invoked with the Skill tool (`disable-model-invocation`), so read the skill's `SKILL.md` and follow it: `$(ls -d ~/.claude/plugins/cache/cursor-plugins/pstack/*/ | tail -1)skills/<name>/SKILL.md`.

## Worktree slots (every role)
Get a slot only with `SLOT=$("${AI_SETUP_ROOT:-ai-setup}/bin/ai-slot" <branch> <holder>) || exit 1` and return it with `ai-slot --return "$SLOT"`. `ai-slot` exits non-zero when the pool is full or the lease comes back empty, so a failed lease stops you instead of falling through to the main checkout. Keep `$SLOT` in a shell variable, never in a shared file. Run every git command as `git -C "$SLOT" ...`. Builders, reviewers and QA never run `checkout`, `reset` or `rebase` in the main checkout. (This happened twice on 2026-12-05.)

- **A full pool means wait, then report.** `ai-slot` waits up to 8 minutes and prints your queue position, so call it with the Bash tool timeout set to 600000 ms. Exit 75 means the pool stayed full: log BLOCKED (pool full) in the ticket and stop; a builder also sets its ticket to `blocked`. Never improvise a worktree.
- **In a treehouse repo every worktree comes from `ai-slot`**, review and deploy checkouts included. `ai-guard` denies `git worktree add`, even inside text: write such text with the Write tool and pass the file (`git commit -F`, `--body-file`).
- **Claude Code worktrees carry no env files**, by design. Lease a slot for anything that needs them.
- **Throwaway fixture repos** (tests, experiments): run their git commands as `git -C <fixture> …`. A literal `-C` naming a repo without `treehouse.toml` is judged on that repo. `cd <fixture> && git worktree add …` is still judged on the session's project, so it is denied.
