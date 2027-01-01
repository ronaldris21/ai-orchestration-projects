# Kickoff trial: a brand-new project, 2026-12-31

**Verdict: ai-setup is not ready for a brand-new project.** With no GitHub remote, which the kickoff skill says is supported, its own gates refuse to assign, lease a first worktree, check freshness or merge, and the first command of kickoff fails because `AI_SETUP_ROOT` is not set in a repo that has no project yet.

Trial: plugin source 0.5.46 run by path; product `shortlink` (Node only, JSON file, local tickets, no remote); macOS, Node 24.17.0, pnpm 12.26.0, treehouse present. The trial repository was a throwaway folder.

## Frictions, worst first

Types: **B** blocks a new project · **P** needs a person · **A** assumes Hourglass, pnpm, Docker, Jira or GitHub · **U** unclear text.
"Min" is minutes lost by the agent running the trial, not a person's time.

| # | Type | What the text said | What happened | Min | Fix |
|---|---|---|---|---|---|
| 1 | B | Kickoff step 1: `"${AI_SETUP_ROOT}/bin/ai-doctor"` | `ai-session-start` exits before exporting anything when there is no `projects/*/.ai-setup`, so the variable is empty: `/bin/ai-doctor: no such file`, exit 127. Found the root by hand. | 0.5 | Use `${CLAUDE_PLUGIN_ROOT}` in kickoff, or export `AI_SETUP_ROOT` in every git repo. Add a fresh-repo test. |
| 2 | B A | Kickoff: "GitHub is optional: without a remote, the team works on local branches" | `ai-risk` reads `riskPaths` only from `origin/dev`, so every ticket is `high` and `ai-assign` refuses LNK-1. Took the documented way: wrote a `## Plan` and logged `PLAN APPROVED`. | 1 | With no `origin`, read local `dev`. Add a no-remote end-to-end test. |
| 3 | B A | TEAM.md: builders lease with `ai-slot`; "never improvise a worktree" | First lease of a new branch fails: `cannot reset t/LNK-1-shorten to origin/dev`. It leaves the slot leased and the branch behind. A retry "succeeds" only because the branch now exists, and skips the reset to base. | 1 | Fall back to local base; on any failure, return the lease and drop the new branch. |
| 4 | B A | TEAM.md: "Without a remote, the ticket log is the PR" | `ai-fresh-base` exits 4 (cannot fetch), `ai-merge` needs a PR number (`no git remotes found`), `ai-pr-evidence --check` fails and `reviewer.md` calls that blocking. No local merge procedure exists. Merged with `git merge --no-ff` by hand, so no gate checked it. | 0.5 | A local mode in `ai-merge` (ticket ID + SHA) and `ai-fresh-base`; say in `reviewer.md` what to skip. |
| 5 | B | Kickoff step 5: `pnpm pipeline ci \| preview \| deploy \| status`, "as described in TEAM.md and the orchestrate skill" | No template or script. The CI record the gates need (`.ai-setup/runs/ci-sha/<sha>.json` with `sha`, `endSha`, `ok`, `clean`) is specified only inside `ai-ci-record`. Wrote a minimal `ci`/`status`; no preview or deploy. | 1 | Ship a starter pipeline in `templates/` that writes the record. |
| 6 | B A | TEAM.md, builder and kickoff say `pnpm pipeline ci` | pnpm 12.26.0 has its own `pipeline` command: `ERR_PNPM_NO_PIPELINES`, exit 1. Only `templates/rules/scripts.md` says to use `pnpm run pipeline`. | 0.3 | Say `pnpm run pipeline` everywhere, or make the command a config key. |
| 7 | B U | Kickoff "Done when": three environments healthy, a `verify-<app>` skill that has run, `classes.tsv`, an enforcers table | No template for the skill, `classes.tsv` (format is in `ai-classes` comments), the enforcers table or the port table. `ai-doctor` gives the same result before and after kickoff, so nothing checks "done". Most items were not met here. | 0.5 | Bootstrap writes stubs; `ai-doctor --project` checks each "done" item. |
| 8 | B U | TEAM.md: treehouse is used "when ... installed and the repo has a `treehouse.toml`" | Kickoff never creates `treehouse.toml`. `ai-slot` runs treehouse anyway and created `~/.treehouse/links-6cd97c`, outside the project. Without treehouse there is no allowed way to get a worktree (from reading the script). | 0.3 | Kickoff creates the file, or `ai-slot` falls back to `git worktree add`. |
| 9 | A | README: Docker and pnpm are needed; kickoff: each environment has "its own database container" | A Node-only product fails preflight on a machine without Docker (checked by hiding it from `PATH`). | 0.2 | Doctor requires Docker and pnpm only when the project's config asks for them. |
| 10 | B U | Kickoff never says to commit or create branches | The gates and TEAM.md expect `dev`, `testing`, `main`. Bootstrap leaves everything untracked on one unborn branch. Made the commit and `dev` by choice; `testing` was never made. | 0.3 | Bootstrap or a kickoff step makes the first commit and the branches. |
| 11 | A | Templates: `CLAUDE.md`, `config.json`, `templates/rules/` | Next.js, Postgres, Drizzle, Vercel, :3000, `src/app/`, `workspace_id`. All had to be rewritten or left wrong (the copied rules still say Drizzle). | 1 | Stack-neutral templates, with the Next stack as a preset. |
| 12 | A U | `config.json` ships `"uiScenes": true`; kickoff step 3 does not mention it | A `ui: true` ticket without `## Scenes` is refused. The scene checks the builder must then add are Playwright files. | 0.2 | Default `false`; kickoff turns it on for a web stack. |
| 13 | U | Kickoff step 2: copy `ai-setup/templates/rules/*.md` | That path does not exist in a new repo; the plugin is installed elsewhere. | 0.2 | Bootstrap copies and prefixes the rules itself. |
| 14 | U | TEAM.md: `ai-next-id "$AI_SETUP_TICKETS"` | Unset in the first session (see 1). In this trial's shell it pointed at another project's tracker, and following the text would have reserved the ID there. Overrode it. | 0.2 | `ai-next-id` finds the tracker from the current folder and warns on a mismatch. |
| 15 | U | `reviewer.md`: `classes.local.tsv` is gitignored | Bootstrap does not ignore it; it showed as untracked. It also does not ignore `node_modules/`, which the first `pnpm run` created. | 0.2 | Add both lines to bootstrap. |
| 16 | U | README "Files it writes": kickoff adds `.worktreeinclude` | Bootstrap writes `.ai-slot-include` and deliberately never `.worktreeinclude`. | 0.1 | Fix the README line. |
| 17 | U | README: `python3`, git 2.38, treehouse are needed | `ai-doctor` checks none of them. | 0 | Add the checks. |
| 18 | U | Ticket log entries carry a time | `ai-assign` writes UTC, so its line read 2027-01-01 00:50 between entries of 2026-12-31 18:51 local. | 0 | One time format with a zone. |

## Needs a person (not done in this trial)

- Install the plugin, pstack and ravn-core (`claude plugin marketplace add` / `install`): writes under `~/.claude` and needs GitHub access. README says none of these commands has run on a clean machine.
- Start a new session, and type `/ai-setup:kickoff` (the skill has `disable-model-invocation`).
- Install Docker, pnpm and treehouse where missing. `ai-doctor` warned that the CLI was not logged in for headless dispatch.
- Decide stack, ports and persona accounts. Defaults taken here: ports 3390-3392, prefix `LNK`, `maxBuilders` 1, JSON file per environment, project scope install skipped, clone-map and PM skipped, one M0 ticket written by the orchestrator.

## What worked

- `ai-bootstrap`: one run, clear output, overwrote nothing, right ignore lines for secrets and runtime files.
- `ai-doctor` with its real path: readable PASS/FAIL/WARN.
- `ai-next-id` and `ai-ticket-check`: reserved LNK-1 and accepted the ticket.
- `ai-assign` after the plan approval; `ai-slot --return`; `ai-ci-record` on the minimal pipeline's record.
- Independent review was the strongest part. The first `ai-setup:reviewer` run found two real defects in code with a green CI: a multi-byte character split across chunks stored a wrong URL, and two acceptance criteria were not proven by the tests. A second, fresh reviewer approved the fix.
- After kickoff, `ai-session-start` found the project and printed the right paths.

## How far the loop got

Preflight, bootstrap, config, commit, ticket, assign, worktree, build, CI (3 tests), smoke test on :3390, review (changes), fix, review (approved), `git merge --no-ff` into local `dev`, CI green on `dev`, ticket `testing`. No QA, `testing` branch, release, deploy or production.

Not tested: plugin installation; the hooks inside a session opened in the new repo; `/ai-setup:orchestrate`, builder and QA agents (the trial agent built the ticket itself); pstack steps. The reviewers ran from this session's installed plugin (the CLI listed 0.5.18) while reading TEAM.md from 0.5.46 source. No `ai-guard` refusal occurred.

Left behind: the trial repo, and the treehouse pool `~/.treehouse/links-6cd97c` (80 KB, slot returned). No server is running.
