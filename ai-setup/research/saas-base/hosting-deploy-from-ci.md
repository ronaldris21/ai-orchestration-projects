# Where should production deploys run: the Mac, Actions, or a private runner/server?
Research only; no recommendation. Docs read 2027-01-01; code at `origin/dev` b9ad3dc3. "(inferred)" = my reading, not a doc statement.

## Starting fact
Production is Docker Compose on the Mac; app and database listen on loopback only (`projects/hourglass/infra/docker-compose.yml`).
A GitHub-hosted runner cannot deploy to it. Actions needs production moved to a reachable host, a tunnel/SSH into the Mac, or a self-hosted runner on it (inferred).

## GitHub facts
**Free runners and limits**
- Standard runners are free and unlimited for public repos: Linux x64 has 4 CPU, 16 GB RAM, 14 GB SSD, a new VM per job. [runners](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)
- Larger runners are billed even on public repos; self-hosted runners are free. [billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions)
- Job 6 h; run 35 days; 20 concurrent jobs on Free (5 macOS); approval wait 30 days; self-hosted queue 24 h. [limits](https://docs.github.com/en/actions/reference/limits)
- Outbound IPs are not a stable allowlist (relevant to opening a server's SSH port to runners). [runners](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)

**Approval gate**
- Public repos on Free get required reviewers (up to 6, one approves), wait timer, branch/tag restriction, environment secrets; "prevent self-review" and admin bypass are settings. [environments](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)
- A job gets environment secrets only once sent to a runner, so after the rules pass. [concept](https://docs.github.com/en/actions/concepts/workflows-and-actions/deployment-environments)
- A required reviewer can also approve through the API (classic token: `repo` scope). [API](https://docs.github.com/en/rest/actions/workflow-runs)
  What this means for this repository: to harden; details kept outside the repository.

**Fork pull requests**
- `pull_request` from a fork: no secrets, read-only `GITHUB_TOKEN`. `pull_request_target` and `workflow_run` can reach secrets. [events](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows)
- Default: only first-time contributors need approval to run workflows; "all external contributors" is available. [settings](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository) (for this repository: to harden; details kept outside the repository)

**Self-hosted runner on a public repo**
- GitHub: it "should almost never be used for public repositories": a pull request can run code on it and compromise it persistently. Environment reviews do not isolate it. [secure use](https://docs.github.com/en/actions/reference/security/secure-use)

**OIDC (no long-lived cloud keys)**
- Short-lived per-job token; needs `id-token: write`. [OIDC](https://docs.github.com/en/actions/concepts/security/openid-connect) · [AWS trust policy on `sub`](https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-aws) · [Google Workload Identity Federation, at least one condition](https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-google-cloud-platform)
- With an environment, `sub` names the environment, not the branch: restrict branches on the environment. [reference](https://docs.github.com/en/actions/reference/security/oidc)
- It covers cloud APIs; plain SSH to a server would still need a stored key (inferred).

**Concurrency and cancel**
- One running per group; by default one pending, which a newer run replaces; `queue: max` holds 100 (not with `cancel-in-progress`); order not guaranteed. [syntax](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax)
- Cancel sends SIGINT, SIGTERM after 7.5 s, kills the process tree 2.5 s later. [cancellation](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-cancellation)

**Logs, artifacts, caches**
- Public repo: "Actions history and logs will be visible to everyone." [visibility](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/managing-repository-settings/setting-repository-visibility) Viewing needs a signed-in account. [logs](https://docs.github.com/en/actions/how-tos/monitor-workflows/use-workflow-run-logs)
- Secret redaction in logs is not guaranteed. [secure use](https://docs.github.com/en/actions/reference/security/secure-use)
- Artifacts and logs: 90 days by default, 1–90 on public repos. [settings](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository) Download needs only read access. [download](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/download-workflow-artifacts)
- Caches: dropped after 7 days unused, 10 GB; no sensitive data, since pull requests (forks too) can read base-branch caches. [caching](https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching)
- So a production dump must never be an artifact or cache: on a public repo, read access is everyone, and the dump is every customer's data. Not a backup store either (90 days at most).

## What moving to hosted runners would change (`scripts/lib/deploy/`, `scripts/lib/cd/`, `lock.ts`)
- **Lock.** `deploy` is a Postgres advisory lock on the testing server (`lock.ts` reads `.env.testing`). A fresh runner's db-test excludes nobody.
  It must move to a lasting database (e.g. production's). `concurrency` covers only Actions runs, not a rollback typed on the Mac. `docs/deploy.md` ("Moving it to an external CI/CD") assumes the lock is already on the target database; it is not.
- **Cancel safety.** `guard.ts` swaps production back on SIGINT/SIGTERM, then waits for health (up to 90 s). Actions kills after about 10 s, so a cancel mid-swap can leave production half-changed (inferred).
- **History.** `.ai-setup/deploys.tsv` is gitignored and on disk: preflight, `rollbackChoice` and CD's rollback pins read it. Empty on each runner: rollback loses its target, and a rolled-back commit can be redeployed. Needs a durable store.
- **Images.** `hourglass:<sha12>` is local only. Rollback requires the image to exist, and the old-app rehearsal runs the previous one: needs a registry or a persistent Docker host.
- **Backups.** `.ai-setup/backups/`, mode 600, newest 10, pruned after a proven restore. They would die with the VM: upload off-host before migrating, and change the restore hint. Target not chosen yet (`20261206-1331`).
- **Rehearsal on production data.** The dump is restored into db-test on a GitHub VM: customer rows leave our hosts, and the disk is 14 GB.
- **Public output.** The backup step prints table and row counts; migration or restore errors can quote row values. `maskSecrets` masks secrets, not customer data. Do not upload `runs/deploy-regression/`.
- **Testing step.** A production deploy first deploys app-test and smokes it. A hosted runner has no lasting testing environment.
- **Reach.** The pipeline runs `docker compose` locally and dials the database on loopback: needs a remote Docker host plus a tunnel, or a rewrite.
- **Smaller.** No CI record on the runner, so deploy tests run inline (about 7 min). `rollback --to` needs a terminal. `.env.*` files must be written from environment secrets.

## Three choices
| | Mac (today) | Actions, hosted runner | Private runner, or the server itself |
|---|---|---|---|
| Prerequisite | none | production on a reachable host | an always-on host (the Mac counts for CLK-101's design) |
| Production secrets | gitignored `.env.production` on the Mac | environment secrets / OIDC | stay on the host |
| Approval record | none from GitHub | required reviewers (see token caveat) | host permissions; or reviewers if driven by Actions |
| Lock, history, images, backups | work as written | all four need new homes | work as written if state stays on that host |
| Logs | local | public | local, unless run through Actions |
| Needs the Mac awake | yes | no | no for a server; yes if hosted on the Mac |
| Main risk | one disk holds database and backups; access: to harden; details kept outside the repository | public logs, customer data on runners, cancel window | host upkeep; a self-hosted runner on the public repo is advised against |
| Work | none (off-host backups still due) | large | small to medium (inferred) |

Variants of the third choice (no GitHub runner on the public repo in either of the first two):
- Pull: the host polls `main` and deploys, as `pnpm pipeline cd` already does. No inbound port, no Actions.
- [CLK-101](https://ronaldris.atlassian.net/browse/CLOCK-104) (ticket blocked): root-owned runner and separate user on the Mac. What it leaves open: to harden; details kept outside the repository.
- Runner registered to a separate private repo: keeps fork pull requests away; no required reviewers there on Free (per the environments page).

## Open for the owner
1. Is production staying on the Mac? If yes, hosted runners are out unless the Mac is opened to them.
2. May customer data be restored on a GitHub VM? If not, rehearsal and backup must stay on a host of ours even if Actions only triggers.
3. Is the goal an approval agents cannot give? What that takes: to harden; details kept outside the repository.
4. Off-host backups are an open ask and apply to all three.
