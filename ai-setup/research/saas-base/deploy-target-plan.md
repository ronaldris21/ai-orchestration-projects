# Deploy targets: two small interfaces for the deploy pipeline

**Base commit: `1c529f0c092f9be42731a1ce5c44c9745a346097`** (`origin/dev`, merge of batch 30, PR #414). All `file:line` are at that commit, relative to `projects/hourglass/`. Batch 30 changed no non-test file in `scripts/lib/deploy/`.
Architect, 2027-01-01. Plan only: no ticket, branch or product code. **No host is chosen and nothing below assumes one.**

**Evidence.** I put the interfaces of section 2 in a throwaway copy of the base commit, moved `pipeline.ts`, `guard.ts`, `old-app.ts` and `docker.ts` behind them (101 changed lines) and ran `tsc`. All non-test code compiles. Four test files need their stand-ins wrapped. No test was run, so "no behavior change" is designed, not proven. The drafts are kept outside the repository.

## Recommendation
- **Do now (steps 1 to 3):** harden which Docker the deploy uses, record today's Docker commands in a test, put the database behind its interface.
- **Wait (step 4, the app interface)** until a host is near or CLK-101 is unblocked. It is a cheap change to the production swap with no second user today, and five open tickets change the same function.
- **Only after a server is chosen:** steps 5 to 8.

## 0. Corrections to section 6 of `hosting.md`
| It says | The code says |
|---|---|
| `interface AppTarget` | The name is taken: `AppTarget` (`docker.ts:34`), `DbTarget` (`database.ts:51`). I use `AppHost` and `DatabaseHost` |
| `release`: "the old one serves until the new one is healthy" | False today. `up --force-recreate` (`docker.ts:70`) stops the old container first. There is a short gap, and a failure is repaired by swapping back (`guard.ts:100`) |
| A separate `rollback(to: ReleaseId)` | Rollback, swap-back and deploy are one operation: start the image of a commit (`pipeline.ts:471`, `:671`, `guard.ts:106`). A second method would be a second way to change production |
| `running(): {…} \| null` | There is a third answer, "cannot tell" (`OldAppError`, `docker.ts:116`, CLK-297). It must never become `null`, or the old-app rehearsal is skipped |
| One `url()` | There are two roles: the address a browser opens (smoke) and every address that must be healthy (`docker.ts:31-33`). The rehearsal's boot check uses no URL: it runs inside the container (`docker.ts:448`) |
| `backup()`: "dump or provider snapshot, with row counts" | Counts come from the same exported snapshot as the dump (`database.ts:67-83`) and must match exactly after the restore (`pipeline.ts:434`). A provider snapshot with counts taken separately would fail whenever a row is written in between |
| `copy(): { url, drop() }` | Not enough. The throwaway app needs the copy's address **as seen from its container** (`database.ts:115`) |
| `directUrlName()` only | Migrations need the URL itself (`pipeline.ts:466`). The app gets the same value, with the host rewritten by the entrypoint (`infra/docker-compose.yml:34`) |
| `secretNames()`: "refuse a deploy that misses one" | New behavior, not a move. Today only the whole file is compared with the main checkout's (`settings-file.ts:10`). CLK-103 brings the list and the refusal |
| `preview` is part of the app target | Previews are a local Node process (`scripts/lib/preview.ts`, `server.ts:57`), not a container. Left out |
| "The shared part keeps the lock, the history" | Both are tied to this machine (rows 12 and 13 below). True only while one machine deploys |
| "Docker on this machine: Done" | The behavior is, the interface is not |
| Server row: "backups off the server" | Already so: the dump streams to a file on the machine that deploys (`database.ts:71-76`). The open point is the reverse: real customer data on that machine, in the dump and in the rehearsal |
| The order of steps | Leaves out the regression on the release image (`pipeline.ts:386`), the old app's write smoke on the copy (`:529`) and the address check (`:460`) |

## 1. Every coupling to this machine
| # | Coupling | Where |
|---|---|---|
| 1 | Which Docker engine the deploy calls reach: to harden; details kept outside the repository | |
| 2 | Compose file, project, network and service names | `deploy/docker.ts:16-17, 38-44, 74-85` (any other file is refused); `infra/docker-compose.yml:4, 46-94`; `cd/develop.ts:12-21`; `pipeline-commands.ts:77`; `mem-guards.ts:12, 50`; `mcp-postgres.sh:27` |
| 3 | The image exists only in the local store: build, lookup, list | `deploy/docker.ts:96-113`; `old-app.ts:31`; `deploy/pipeline.ts:374, 636, 665`; `cd/develop.ts:83-88`; `pipeline-commands.ts:41`; `deploy-tests-preflight.ts:9-11` |
| 4 | Swap and read through local Compose | `deploy/docker.ts:70, 132-143, 238-258`; `cd/develop.ts:99`; `pipeline.ts:163` |
| 5 | Loopback addresses and fixed ports | `deploy/docker.ts:39-42`; `cd/plan.ts:14-18`; `cd/exec.ts:29`; `cd/develop.ts:46`; `health-status.ts:44-46`; `pipeline-commands.ts:33-37`; `app-urls.ts:8-31`; `src/config/ports.ts:5-7`; compose `:50, 59, 67, 74, 87`; `docker-compose.app-dev.yml:25` |
| 6 | Who owns the port: `docker inspect` plus a TCP connect from this machine; the advice says `lsof` | `deploy/docker.ts:162-235`; `old-app.ts:39-41`; `deploy/pipeline.ts:460, 493`; `guard.ts:111` |
| 7 | Backup: a Node session over the published port holds the snapshot, `pg_dump` runs by `docker compose exec` in the same server | `deploy/database.ts:51-56, 63-90` |
| 8 | Restore and copies on `db-test` of the same Docker; the restore advice is a compose command | `deploy/database.ts:93-122, 143-201`; `deploy/pipeline.ts:429-432, 552`; `measure-migration.ts:11, 44-46` |
| 9 | Throwaway apps: same network, database host must be `db-test`, loopback port 3300-3399 | `deploy/docker.ts:335-396, 429-459`; `regression.ts:158`; `prove-error-log.ts:46`; `ports.ts` |
| 10 | Settings are files in the checkout, compared by hash with the main checkout | `env.ts:27-34`; `deploy/database.ts:17-21`; `deploy/pipeline.ts:169`; `settings-file.ts:10`; `cd/worktree.ts:43-45`; `env_file` at compose `:48, 57, 66, 72, 81` |
| 11 | Database guards accept this machine only (`src/db/target-guard.ts:11, 43, 86`; `db-targets.ts:12-26`; `deploy/pipeline.ts:404`). The rest: to harden; details kept outside the repository | `src/db/target-guard.ts` |
| 12 | The deploy lock is an advisory lock on the local testing database | `lock.ts:103-107, 226`; `deploy/pipeline.ts:150` |
| 13 | Records and dumps are files in the main checkout; the work tree and `node_modules` are local | `deploy/pipeline.ts:114-134, 311, 376, 520`; `cd/exec.ts:11-14` |
| 14 | Ownership of leftovers is a pid on this host. The sweep of regression containers checks the pid but not the host | `deploy/database.ts:133-138`; `deploy/docker.ts:324, 420-423`; `db.ts:122, 214` |
| 15 | Memory limits through `docker update`, `docker stats` | `deploy/db-container.ts:66-166`; `deploy/pipeline.ts:405`; `cd/develop.ts:94`; `mem-guards.ts:43, 58, 114` |
| 16 | Logs through `docker logs` (new in batch 30: the email counts in `status`) | `pipeline.ts:156-160`; `csp-report.ts:22-36`; `prove-error-log.ts:58` |
| 17 | Continuous deploy is a macOS launchd job with a worktree in the home folder | `cd/launchd.ts:7, 91-138`; `cd/worktree.ts:10-15`; `nightly.ts:7` |

Paths without a folder are in `scripts/lib/`, except `pipeline.ts` (rows 4, 16), `mem-guards.ts`, `csp-report.ts`, `prove-error-log.ts`, `measure-migration.ts`, `deploy-tests-preflight.ts` and `mcp-postgres.sh`, which are in `scripts/`. `docs/deploy.md` ("Moving it to an external CI/CD") already maps the big pieces.
## 2. The interfaces
New file `scripts/lib/deploy/hosts.ts`, types only. The folder is already in `riskPaths`.
```ts
/** Where the app runs. A release is named by its commit, so rolling back is `release(<earlier sha>)`. */
export interface AppHost {
  readonly name: string;                    // "app-prod": logs and advice
  readonly env: string;                     // what /api/health must report
  readonly publicUrl: string;               // what a browser opens: the smoke
  readonly healthUrls: readonly string[];   // each must report the new commit
  readonly settingNames: readonly string[]; // secret names only; [] until CLK-103's APP_SETTINGS exists
  publish(sha: string, echo: string): Promise<void>; // make the built image available to this host. Local: nothing to do
  isPublished(sha: string): Promise<boolean>;
  assertPublished(sha: string, timeoutMs?: number): Promise<void>; // OldAppError when absent or unknown
  published(): Promise<string[]>;           // tags that `rollback --to` may offer
  running(timeoutMs?: number): Promise<string>; // sha12; "" only when proven none; else throws OldAppError
  release(sha: string, echo: string): Promise<void>; // returns once started. Health is the caller's check. May have a gap
  assertAddress(timeoutMs?: number): Promise<void>;  // nobody else answers on our address
  assertAddressFree(): Promise<void>;       // first deploy
  releaseHint(err: unknown): string | null;
}
/** Where the live database is, and how a disposable copy of it is made. */
export interface DatabaseHost {
  readonly directUrlName: string;           // for messages
  readonly directUrl: string;               // owner, not pooled: migrations and counts. Never logged
  backup(file: string): Promise<TableCounts>; // counts from the dump's own snapshot, or it throws
  copy(file: string, name: string): Promise<DisposableCopy>; // made from the file, so it also proves the backup
  restoreHint(file: string): string;        // what a person would run
}
export interface DisposableCopy {
  readonly name: string;
  readonly url: string;
  forApp(url: string): string;              // the same database as a throwaway container sees it
  drop(): Promise<void>;
}
```
- **Local implementation** (`local-hosts.ts`, about 45 lines): `localApp(t: AppTarget)` and `composeDatabase(db: DbTarget)` only call today's functions. `APP`, `assertComposeTarget` and the stand-ins stay as they are.
- **Stays shared:** the build, lock, history, `waitHealthy`, smoke, migrations, count comparison, second run, old-app rehearsal, `guardRun`.
- **Stays local for every target:** the build, regression and rehearsal (`startThrowawayApp`, `bootCheck`, sweeps) on `db-test`, and the whole development deploy. `cd/develop.ts` swaps with other flags (`--wait`, two files, no `--force-recreate`), so merging it would change behavior.
- **`publish` runs before the migration**, so a failed transfer leaves production alone.
- `applyLiveMemory` (`deploy/pipeline.ts:405`) becomes an optional `tuneMemory` of the plan's testing entry. It is about `db-test`, not about the host.
- **After CLK-104 part b**, `release` takes `{ recovery?: boolean }` and returns `{ role: string | null }`, and `keepOnlyLogin(role)` joins the interface.

Rejected: one interface for both (app and database are chosen apart); a plugin folder or a setting that picks a target (one implementation exists); a third interface for the rehearsal machine (it does not move); a generic "backup reference" for provider snapshots (no provider chosen, and it breaks the exact count check); Kamal, Coolify or Terraform as the layer (each replaces our swap, and that is a choice of host).

## 3. Steps
All steps run the deploy test chain, because `scripts/` and `infra/` are in `DEPLOY_PATHS`. "High" means `riskPaths` asks for an approved plan.

| # | Step and files | Acceptance criteria | Risk | Before a host? |
|---|---|---|---|---|
| 1 | **Harden which Docker the deploy uses** | To harden; details kept outside the repository | High path, small change | **Yes** |
| 2 | **Record today's Docker commands.** New `tests/unit/deploy-argv.test.ts`, extend `fixtures/compose-path-deploy.ts` and `docker-stub`. Tests only | One fixed list each of argv and variable **names** for backup, restore, boot check, old-app start, swap, swap-back and rollback. A changed flag or order turns it red. No value of a setting is stored | Low | **Yes.** It is the proof for 3 and 4 |
| 3 | **Database behind `DatabaseHost`.** New `hosts.ts`, `local-hosts.ts`; `deploy/pipeline.ts`, `old-app.ts`, `fixtures/standin-deploy.ts`, `compose-path-deploy.ts`. About 60 lines | Step 2's lists do not change. `deploy-phases` and the old-app rehearsal are green. A failed restore still drops the copy. `pipeline.ts` no longer imports `backupProduction`, `createRehearsalDb`, `restoreIntoTesting` | High | **Yes, but small value:** the hourly backup and CLK-101 are its next users |
| 4 | **App behind `AppHost`.** Same files plus `guard.ts`, `docker.ts` (`waitHealthyAll` takes URLs), `docker.test.ts`, `deploy-port-squat.test.ts`. About 100 lines | Step 2's lists do not change. `pipeline.ts`, `guard.ts`, `old-app.ts` import no swap, port or image function. "Cannot tell" still refuses (a test per caller). Rollback drill on testing: deploy, roll back, both healthy | High: the production swap | **No.** Do it when a host is near or CLK-101 starts |
| 5 | **Health by URL in the CD loop and `status`.** `cd/plan.ts`, `cd/run.ts`, `cd/exec.ts`, `health-status.ts`, `pipeline-commands.ts`, `scripts/pipeline.ts` | `Pair` carries a URL. The printed lines stay the same, byte for byte, for the three local environments | High path, low impact | No |
| 6 | **Docker over SSH.** New `deploy/ssh-hosts.ts`, `deploy/tunnel.ts`, `infra/server/docker-compose.yml`; `deploy/docker.ts` (`composeTargetProblem` allows exactly this third form) | Section 4, with the stub | High | No |
| 7 | **Prove it on a second machine without an account.** New `tests/server-lab/`, `docs/operations.md` | Section 4, "Proof" | Medium | No, unless the owner wants the proof in order to choose |
| 8 | **Move lock, records and dumps off this machine** | Two machines can't deploy at once. Each row and dump has one home | High | No. Only if a second machine or CI deploys |

Each step is one revert, and no step has a migration. Steps 1 to 4 reach production only with the owner's next release. The tip that deploys brings its own pipeline code, so a fault shows on testing first.

**Where to start:** step 1 after CLK-361; step 2 after CLK-104 part a; step 3 after both of those and CLK-72 part a; step 4 after CLK-103 and CLK-104 part b. CLK-103 and part b change the recorded lists on purpose, in their own PR.

### Overlap per step with the two tickets in progress
| Step | CLK-104 (part a `56c870fa`, not merged; part b not started) | CLK-72 (part a `9375ff7b`, in review) |
|---|---|---|
| 1 | Part b changes `cd/develop.ts`. Different lines of `pipeline.ts` in part a | None |
| 2 | Part a changes `bootCheck` and the URL the new image gets: record after it | None |
| 3 | **Direct.** Part a edits `database.ts` (`dropCopy`), and the rehearsal block of `pipeline.ts` (`createRunRole`, `inNetworkUrl(login.url)`, which becomes `copy.forApp(login.url)`) | `backup/hourly.ts:8-11` imports `backupProduction`, `createRehearsalDb`, `restoreIntoTesting`, `DbTarget`, `COMPOSE_FILE`, and `:144` has its own `docker compose exec`. Keep those exports. Moving the job behind `DatabaseHost` is a follow-up |
| 4 | **Direct.** Part b changes `swapApp`'s signature, `guard.ts` and `pipeline.ts` | None |
| 5 | None | Part b changes `scripts/pipeline.ts` (`status`) and `cd/launchd.ts` |
| 6-8 | The new login is made over `directUrl`, so it also works through a tunnel | Step 8 moves its folder. Its `lock.ts` addition only reads |

At `9375ff7b` CLK-72 changes **no** file in `scripts/lib/deploy/`; it only imports from there.

### Other open tickets that overlap (statuses read 2027-01-01)
- **CLK-361** (in review, `1316a391`): the largest overlap now. It edits `pipeline.ts`, `old-app.ts`, `database.ts`, `history.ts`, `project-dir.ts`. Its `localImages()` becomes `published()`.
- **CLK-101** (blocked on the owner): production on its own Docker behind a runner, `hgprod`. This is a real second implementation of both interfaces. Its plan also replaces the deploy's production part, so agree on one design before step 4.
- **CLK-103** (ready): the settings list, and `swapApp` passes it. It fills `settingNames`.
- **CLK-107, CLK-136, CLK-136b** (ready): compose file per commit, fencing, quiet swaps. All sit inside or around `release`. Security work goes first; step 4 waits or rebases.
- **CLK-138, CLK-142, CLK-137, CLK-339, CLK-174** (ready or parked): small edits in the same folder. **CLK-376** (blocked): which release may follow which.
- **CLK-203, CLK-294, CLK-295** (ready): CD files, step 5. **CLK-200** (ready): loopback database URLs, row 11. **CLK-474** (blocked, its deploy split is on `dev`): keep `pipeline-commands.ts` the only door to the deploy.
- Owner asks: `20261206-1331-offhost-backup-target`, `20261206-1825-prod-docker-daemon-cutover`.

### `riskPaths` (`.ai-setup/config.json` at the base)
Covered: `scripts/lib/deploy/`, `infra/`, `lock.ts`, `db.ts`, `db-targets.ts`, `target-guard.ts`, `ports.ts`, `pipeline-commands.ts`, `repo.ts`, `cd/{plan,run,worktree,exec}.ts`. Other files: to harden; details kept outside the repository. So put all new files in `scripts/lib/deploy/`.

## 4. A second target: Docker on a server over SSH
Testing, build, regression and rehearsal stay on this machine. Only production's `app` and `db` come from `ssh-hosts.ts`.

**What it needs on top**
1. **The endpoint in every call:** `docker --context <name> …`, never `docker context use`. Docker supports `ssh://` contexts; the remote user must reach the Docker socket ([docs](https://docs.docker.com/engine/security/protect-access/)), which is the same as root on that server.
2. **Image transfer without a registry:** `docker image save` to a file, then `docker --context <name> image load`. Afterwards compare the revision label and the layer list, because image ids can differ between stores. **The processor must match:** this Mac builds arm64. An x86 server needs a `--platform` build, and then the regression runs emulated or tests another image than the one shipped.
3. **The database through a tunnel:** `ssh -N -L 127.0.0.1:<claimed port>:127.0.0.1:5432`, a tracked child with `ExitOnForwardFailure`. Today's snapshot method then works unchanged: the session goes through the tunnel and `pg_dump` runs on the server. Before any migration, compare `system_identifier` through the tunnel and through `docker exec`; a difference stops the deploy. This also closes the gap in row 11.
4. **Health and smoke on the public address** with TLS. The address check becomes: our container has the binding (`docker inspect`), and the certificate and commit are right. The local TCP connect (`docker.ts:178`) says nothing about a server.
5. **A compose file of its own:** app and database published on the server's loopback only, plus a TLS proxy that keeps `Host`. Set `TRUSTED_PROXY_HOPS`. Compose should read `env_file` on the side that runs the command, so no settings file is copied, but the values end up in the container's configuration on the server. To be confirmed in the lab.
6. **SSH that fails closed:** `BatchMode`, a pinned host key, connect and keep-alive timeouts, one shared connection. A killed client does not stop work already accepted by the server, so CLK-136b matters more here.
7. **Rollback:** keep the last images on the server **and** the running one here, because the rehearsal starts it locally.
8. **Not covered:** server updates, firewall, disk alerts, and the copy of the dumps to a third place.

**Proof with no account**
| Level | How | What it shows |
|---|---|---|
| A | The recording stub | Every production call carries the context, and no build, test or rehearsal call does. **Guard test:** drop the context from one call and it is red |
| B | A small Lima VM on this Mac with Docker and real SSH, as a second context, project `hgci-<hex>`, invented data | A store that starts empty, another Docker, another network, a real tunnel |
| C | The chosen server, before customers | TLS, name, latency, processor |

Level B, in order: first deploy; second deploy with a migration; a smoke that fails and swaps back; rollback; backup, restore and equal counts. Then cut the SSH connection during the transfer, the dump, the migration and the swap: each run must end with the old or the new version serving and a true record.
- **Turn off Lima's port forwarding.** It forwards the guest's localhost ports by default ([docs](https://lima-vm.io/docs/config/port/), rule with `ignore: true` and `guestIPMustBeZero: false`). Left on, a leftover `127.0.0.1` would pass.
- Lima is not installed here. It needs the usual security check, and CLK-101's plan uses it too. About 2 GB of memory: run it only when no CI runs.
- **Rejected:** Docker inside Docker on this Mac (a privileged container beside production's database), and a second context on the same Docker (same images and addresses, so it proves only level A). Fallback: the lab on a free GitHub runner with invented data, though `dev` has no workflows today.

## 5. Risks
| Risk | Handling |
|---|---|
| A new remote target raises the chance of a wrong production command | Step 1 first; then an explicit endpoint in every production call |
| A refactor quietly changes the production swap | Step 2's lists, `deploy-phases`, a drill on testing, one step per release |
| An interface built for a host nobody picks | Stop after step 3. Step 4 is about 100 lines whenever it is needed |
| Merge conflicts: about ten open tickets touch this folder | The start order above, one pipeline ticket at a time |
| "Cannot tell" turns into "nothing runs" in a new implementation | Written in the type's comment, and one shared test that every implementation must pass |
| The SSH key gives root on the server | No key on this machine before a decision like CLK-101's. The rest: to harden; details kept outside the repository |
| Real customer data on this Mac (dumps, rehearsal) | Same as today, but it matters once there are customers. The owner decides before step 8 |
| The Mac is asleep or lost: no deploys, no lock, no records | Accepted while one machine deploys. Step 8 |
| The connection drops during a migration | A normal migration rolls back. A concurrent index can leave an invalid one behind, which the migrator's leftover check (CLK-164, CLK-175) should catch on the next run: test in level B |

## Questions for the owner (none blocks steps 1 to 3)
1. If a server is likely: arm64 or x86? It decides how images are built and tested.
2. May production data be restored on this Mac once there are real customers?
3. Is CLK-101 still wanted if production may move to a server? Both solve the same separation.
