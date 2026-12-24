# Cloud CI trial (CLK-251)

## 1. Verdict

**NO-GO**, measured 2026-12-24: 7 commits, 2 attempts each, 14 attempts, all on `ubuntu-24.04` (4 vCPU).
typecheck, lint, quality, unit and build agreed with the local record wherever one exists. integration and e2e did not: on the 5 green commits integration failed 6 of 10 attempts and e2e 10 of 10.
Speed and queue are fine: p50 271 s per run (range 236-303), queue p90 3 s over 112 jobs.
Moving only the five agreeing stages would not reach the 30% slot-time bar: local slot time falls about 5% (13% on an app-only PR), because build has to stay local for the visual stage.
The merge gate is unchanged. Do not file the 20-PR ticket until section 3 is fixed and the trial is repeated.

## 2. Results by commit and stage

A cloud cell is `stage command / whole job` in seconds; a local cell is the stage. `FAIL n` is n failing tests. Total is first job created to last job completed. Queue is the wait for a runner, in seconds. Local integration includes the deploy and seed files the cloud skips, so its seconds are not comparable. The runner has Node 24.22.3 and the Mac 24.17.0; both use pnpm 12.26.0. The cloud runs 3 vitest workers.

| commit | run | typecheck | lint | quality | unit | build | integration | e2e | total | max queue |
|---|---|---|---|---|---|---|---|---|---|---|
| `0737340` | local | 4 | 7 | 4 | 16 | 10 | 321 | 108 | 558 | |
| | cloud 1 | 13/36 | 9/23 | 6/38 | 28/45 | 18/35 | 79/128 | **FAIL 6** 164/222 | 236 | 2 |
| | cloud 2 | 10/28 | 9/22 | 10/32 | 27/43 | 21/41 | **FAIL 1** 52/88 | **FAIL 5** 172/266 | 278 | 7 |
| `f105d9f` | local | 5 | 8 | 5 | 18 | 13 | 342 | 120 | 589 | |
| | cloud 1 | 8/31 | 10/25 | 10/27 | 41/62 | 18/46 | **FAIL 2** 67/108 | **FAIL 2** 197/262 | 273 | 3 |
| | cloud 2 | 11/32 | 8/27 | 7/23 | 47/64 | 26/40 | **FAIL 1** 94/133 | **FAIL 5** 172/237 | 248 | 3 |
| `e3daece` | local | 3 | 10 | 7 | 26 | 7 | 457 | 171 | 777 | |
| | cloud 1 | 9/24 | 11/26 | 8/25 | 32/61 | 20/35 | **FAIL 1** 53/84 | **FAIL 4** 165/248 | 259 | 2 |
| | cloud 2 | 7/26 | 12/34 | 7/30 | 31/55 | 18/40 | 81/114 | **FAIL 2** 186/255 | 267 | 3 |
| `329c635` | local | 6 | 8 | 6 | 20 | 13 | 433 | 131 | 697 | |
| | cloud 1 | 7/26 | 10/32 | 8/29 | 37/58 | 20/37 | 78/105 | **FAIL 3** 180/245 | 262 | 4 |
| | cloud 2 | 8/31 | 9/32 | 7/35 | 43/64 | 17/41 | **FAIL 1** 80/112 | **FAIL 3** 166/254 | 271 | 3 |
| `f64182c` | local | 3 | 8 | 5 | 18 | 6 | 388 | 144 | 657 | |
| | cloud 1 | 11/28 | 8/31 | 9/28 | 40/59 | 20/38 | **FAIL 1** 72/106 | **FAIL 4** 171/258 | 271 | 2 |
| | cloud 2 | 12/28 | 11/28 | 6/23 | 40/56 | 17/41 | 78/105 | **FAIL 1** 219/288 | 299 | 2 |
| `2685cf9` (control) | local | 7 | 7 | 5 | **FAIL** 17 | - | - | - | 39 | |
| | cloud 1 | 9/27 | 9/30 | 9/26 | **FAIL 1** 25/49 | 24/42 | 52/86 | **FAIL 1** 211/288 | 303 | 2 |
| | cloud 2 | 8/23 | 11/36 | 7/25 | **FAIL 1** 27/44 | 17/33 | **FAIL 1** 73/99 | **FAIL 3** 178/243 | 258 | 3 |
| `dcf7b8c` (control) | local | 3 | 7 | 5 | 28 | 15 | 470 | **FAIL** 129 | 664 | |
| | cloud 1 | 13/36 | 12/33 | 9/33 | 42/71 | 16/30 | **FAIL 1** 58/95 | **FAIL 4** 190/258 | 278 | 4 |
| | cloud 2 | 7/19 | 15/33 | 6/38 | 41/61 | 24/42 | **FAIL 1** 57/96 | **FAIL 5** 209/288 | 302 | 3 |

| stage | local p50 (5 green commits) | cloud stage p50, range (n=14) | cloud job p50, range |
|---|---|---|---|
| typecheck | 4 | 9, 7-13 | 28, 19-36 |
| lint | 8 | 10, 8-15 | 30, 22-36 |
| quality | 5 | 8, 6-10 | 28, 23-38 |
| unit | 18 | 38, 25-47 | 58, 43-71 |
| build | 10 | 19, 16-26 | 40, 30-46 |
| integration | 388 (all files) | 72, 52-94 (partial) | 105, 84-133 |
| e2e | 131 | 179, 164-219 | 256, 222-288 |

Whole run: cloud p50 271 s against 571 s local for the same seven stages (657 s with migrations and visual). The local figure includes the deploy files (about 290 s), so this is not a like-for-like speedup. Each cloud stage command except integration was slower than the Mac. Install took p50 4-5 s per job with no cache; the browser install p50 22 s.

Counts: in every attempt the unit and integration test counts equal the local log for the same files, e2e passed plus failed equals the local total, nothing was skipped, and the quality line is identical. Local CI stops at the first failing stage, so `2685cf9` has no local record after unit. The comparison with the local test counts was not independently checked: the review did not open the slot logs, and column (c) of section 8 rests on it.

Uncertainty. Few runs. 14 agreeing attempts of a fast stage still allow a disagreement rate of about 19% (95% upper bound). Integration failing 6 of 10 puts its failure rate between about 31% and 83% (95%). e2e failing 10 of 10 puts it above 74%. These treat attempts as independent; two attempts of one commit are not, so the real uncertainty is wider.

## 3. Disagreements

### e2e

| spec | failed in | what the log shows | class |
|---|---|---|---|
| `tracker-mobile-row.spec.ts:83` (320 px) | 14/14 | scrollWidth expected <= 320, received 330, every time | platform, deterministic |
| `reports-weekly.spec.ts:152` (375 px) | 2/2 (only `0737340` has it) | viewport ratio expected 1, received 0.9980010986328125 | platform, deterministic |
| `reports-states.spec.ts:177` | 8/14 | `boundingBox()` returned null | timing |
| `reports-states.spec.ts:217` (375 or 320 px; `:216` on `2685cf9`) | 8/14 | `boundingBox()` returned null | timing |
| `reports-states.spec.ts:249` (`:248` on `2685cf9`) | 7/14 | `boundingBox()` returned null | timing |
| `calendar.spec.ts:106` | 1/14 | `boundingBox()` returned null ("not visible") | timing |
| `manual-entry.spec.ts:57, :75, :114` | 2/2 on `dcf7b8c` | the same three as the local record | agrees (control) |

**Timing class.** These specs call `boundingBox()` right after `goto`, with no visibility wait, on pages that stream behind `loading.tsx`; the element is in the document but not yet shown. That is an inference: the page state at failure is not in the log. It fits because the set of failures changes between attempts of one commit, and the same null box has failed on the Mac under load (CLK-239, CLK-21). CLK-239 (PR 213), merged into dev after the trial commits were measured, changes `reports-states`; it leaves `calendar.spec.ts` alone. The trial did not run it.

**Platform class.** Not a timing problem: the values repeat exactly. Two differences remain and the trial did not separate them.
- Fonts (leading). The app ships no web font; on the runner `system-ui`, `ui-sans-serif` and `sans-serif` all resolve to DejaVu Sans, which is wider than the Mac's system font. If this is the cause it is a product defect, not a CI artifact: the tracker would scroll sideways at 320 px for a user with that fallback.
- Browser build. The Mac runs a cached headless shell, revision 1243 (Chrome 153). The runner installs revision 1255 (Chrome 159), the one Playwright 1.65.2 pins. Local e2e is therefore testing an older browser than the lockfile says.
- To settle it: run the two specs on the Mac with revision 1255.

Ruled out for both classes by the log or the code: viewport (set by the specs, and clientWidth was 320), missing env values (the app server environment is built by the same code on both, and the other e2e tests pass). Time zone (runner UTC) and locale (`C.UTF-8`) are unlikely but not excluded for the platform class.

### integration

| test | failed in | what the log shows | cause |
|---|---|---|---|
| `login-ceiling.test.ts` tests 9, 3, 13b | 4, 2 and 1 of 14 | `blockedUntil` null; a retry value `undefined` instead of 880; a different readout | race in the test's setup: 16 failures sent at once, a committed batch-mate still counted as in flight, so attempts near 100 are refused uncounted. Read from the code; builder-clk239 found the same for 13b |
| `ports.test.ts` "skips a port that something already answers on" | 2/14 (both `f105d9f`) | `EADDRINUSE` on 54218 and 55948, then a 20 s timeout | the test picks a pid-keyed port from 20000 up, which on Linux can fall in the ephemeral range; `listen` errors and never calls back. Which socket held the port is not in the log |
| `entry-overlap.test.ts` "moving the start back over finished entries" | 1/14 | `invalid input syntax for type integer: "3600.001"` | `seed()` got two `hoursAgo()` values from two clock reads; 1 ms apart gives a non-integer duration. Could happen anywhere; fixed by CLK-237, see below |

CLK-239, now on dev, changes the `login-ceiling` setup; the trial did not run it.

The `entry-overlap` flake was already fixed before the first run: CLK-237 (`bfb5b01`, on dev through PR #201 at 03:26Z; the first run was at 09:02Z) makes `seed()` round both times to whole seconds. The one failure was on the control `2685cf9`, which does not contain that commit.

The `ports.test.ts` and `calendar.spec.ts:106` items are CLK-324, merged into dev at 12:02Z, after the trial commits were measured; the trial did not run it.

None of these is fixed here: each fix edits a test, and no test, timeout, worker count or time zone was changed to suit the runner.

## 4. What stays local

| what | tests | why |
|---|---|---|
| `tests/e2e/visual/` (`test:visual`) | all | the baseline is rendered on darwin with zero pixel tolerance |
| `tests/integration/deploy-phases.test.ts`, `deploy-old-app-rehearsal.test.ts`, `deploy-port-squat.test.ts`, `deploy-previous-image.test.ts` | 18, 3, 4, 1 | need Docker's compose project and network, the `db-test` container, an ancestor image and a link to the production env file. On a bare runner some would skip silently and look green |
| `tests/integration/seed.test.ts` | 37 | writes to the development server |
| `tests/integration/db-url-loopback.test.ts` | 2 | one case reads the development env file; excluded whole, since a CLI argument can't drop one case without marking it skipped |
| `migrations` stage | n/a | compares with today's `dev`, so old commits are not comparable. Not tried |
| deploy, deploy rehearsal, anything on the compose stack | n/a | needs this machine's containers and production backups |

The cloud integration job ran every other integration file (44 of 50 at `0737340`, 526 of 591 tests). Read it as "integration, partial", never as "integration passed".

macOS runners do not change this list. GitHub's arm64 macOS runners have no nested virtualization, so no Docker; the standard one has 3 cores and 7 GB; the free plan runs 5 macOS jobs at once. Whether an M1 runner matches this Mac's baseline pixels was not tested.

## 5. Local slot time per run

The plan's figures assumed every cloud stage is GO; its baseline came from 34 local runs. The second column starts from the p50 of this trial's 5 green commits (657 s) and moves only typecheck, lint, quality and unit (4, 8, 5 and 18 s).

| local slot time | plan's estimate | only the agreeing stages moved |
|---|---|---|
| deploy tests run | 590 s to 375 s (-36%) | 657 s to about 622 s (-5%) |
| app-only PR with CLK-246 (its estimate) | 270 s to 120 s (-55%) | 270 s to about 235 s (-13%) |

## 6. Capacity

The free plan runs 20 jobs at once, so two 8-job runs. One job for typecheck, lint, quality, unit and build (about 105 s: stage medians plus setup, an estimate, not measured), plus integration and e2e, gives three jobs per run and six runs at once. No cache is needed: install is 4-5 s.

## 7. What a stranger's fork PR could do

The trial's workflow never starts for one. A fork PR can still add its own `pull_request` workflow, with or without this ticket, because GitHub runs the file from the PR's merge ref.

- **Minutes:** free on a public repo, but it shares the owner's 20 concurrent jobs, up to 6 h each, so it can stall our cloud CI. Concurrency group names are shared across a repository's workflows, so naming ours could cancel our runs. The docs do not say whether that holds for a fork's run; not tested. Denial only.
- **Caches:** its writes are scoped to `refs/pull/<n>/merge` and only re-runs of that PR can restore them, so it can't poison ours. It can read the base branch's caches and push old ones out of the 10 GB limit. We have none.
- **Artifacts:** it can upload files that appear on our run pages. Never trust or link one.
- **Token and secrets:** read-only token, no secrets (the repo has 0).
- **Approval today is `first_time_contributors`:** anyone with one merged PR or commit runs without asking. An `if:` in our workflow does not stop a fork, which can delete it. Only the repository setting does. The orchestrator filed the ask for the owner (`human-required/`, item `20261224-0850-approve-outside-prs-for-actions`, not part of this PR).

## 8. Go or no-go per stage

A stage is GO when (a) every attempt on the green commits agrees with the local record, or the difference has a named fix that edits no test, (b) both attempts on a commit agree, (c) test counts match with no extra skips, and (d) a control that covers it fails on the same tests.

| stage | a | b | c | d | result |
|---|---|---|---|---|---|
| typecheck, lint, quality, build | yes | yes | n/a, same output | no control makes them fail | agrees, no control |
| unit | yes | yes | yes | yes: `2685cf9` failed the same test both times | GO |
| integration (partial) | no | no | yes | no control covers it | **NO-GO** |
| e2e | no | no | yes | yes: the three `manual-entry` tests failed both times, among 4 and 5 failures | **NO-GO** |

Overall: **NO-GO**. Met: total p50 4.5 min (bar 10), queue p90 3 s per job (bar 60). Failed: integration and e2e are NO-GO, and local slot time falls about 5%, not 30%.

Recommendation, in order:
1. CLK-239 (the `reports-states` and `login-ceiling` races) is on dev now; the repeat will show whether it is enough.
2. CLK-324 (the `calendar.spec.ts:106` wait and the `ports.test.ts` range) is on dev now; the repeat will show whether it is enough.
3. Settle fonts against browser build on the Mac, then fix the 320 px and 375 px layouts or ship a font.
4. Make local e2e run the browser Playwright pins.
5. Repeat this trial on commits that include those fixes, with this workflow and new targets. Only then file the 20-PR ticket.

The workflow, its target list and the env generator with its test are not on dev: nothing there could start them. CLK-278 restores them from `8dff1a84ab0530ad4fc24e79f282d5626a93862a`, from the repo root:

```sh
git checkout 8dff1a84ab0530ad4fc24e79f282d5626a93862a -- \
  .github/workflows/hourglass-ci.yml \
  .github/hourglass-ci-targets.txt \
  projects/hourglass/scripts/ci/runner-env.ts \
  projects/hourglass/scripts/ci/runner-env.test.ts
```

## 9. 20-PR phase and merge gate (design; nothing built)

**20-PR phase.** Start it only after the findings in section 3 are fixed and the trial's numbers repeat.
- `on: pull_request: branches: [dev]`, `permissions: contents: read`, never `pull_request_target`, one concurrency group per PR.
- Check out `github.event.pull_request.head.sha`, not the default merge ref, so the result belongs to the reviewed head, the same SHA as the local record. `ai-fresh-base` already requires the head to contain the `dev` tip, so the head's tree equals the merged tree.
- Our branches only: every job has `if: github.event.pull_request.head.repo.full_name == github.repository`, and the reader ignores runs from any other repo. That keeps honest forks out; the owner's setting is what stops hostile ones.
- The security check for this phase allows `pull_request:` and exactly those two `github.event` expressions (one in `with:`, one in `if:`), still none in `run:`. The target list and `target` job go away.
- Local CI keeps running in full and still decides the merge.

**Gate.** Trust only what GitHub's API says about a run. Statuses, check names, comments, artifacts, logs and job outputs can be created by a PR or by anyone with write access. A script on the Mac, run by the orchestrator at merge time, requires:
1. `path` is our workflow, `event` is `pull_request`, `head_repository.full_name` is our repo, `head_sha` is the reviewed head, status `completed`.
2. Workflow integrity: the PR changes nothing under `.github/`, and the workflow's git blob at `head_sha` equals the one on `origin/dev`. GitHub ran the file from the merge ref, which is then our own version, and that version fixes which commit was checked out. A PR that edits the workflow needs a full local run.
3. In the latest attempt, every job on a list kept on `dev` appears once with conclusion `success` on a GitHub-hosted runner. `skipped`, `neutral` or missing fails. More than one attempt is recorded as a flake.
4. A local record for the local-only stages at the same SHA. The script writes a separate record (`source: github`, run id, attempt, blob) and reads the run again just before the merge.

What stays open: a PR can weaken `package.json` scripts, configs or tests. Local CI has the same hole, covered by review and `ai-test-edits`; changes to those files should also force a full local run.

Before any later workflow uploads an artifact, it needs a value search in the same job, because only that job knows the generated value: read it from the env file, search every file to be uploaded (Playwright traces are zips), and fail before the upload on a match. The trial uploads nothing, so none is built.

## 10. Runs

| commit | run (attempts 1 and 2) | workflow commit |
|---|---|---|
| `0737340` | https://github.com/ronaldris21/ai-orchestration-projects/actions/runs/51551186994 | `a554cf58073f` |
| `f105d9f` | https://github.com/ronaldris21/ai-orchestration-projects/actions/runs/51553250770 | `28cb09ed09d4` |
| `e3daece` | https://github.com/ronaldris21/ai-orchestration-projects/actions/runs/51555027205 | `5a1e03e5d5a8` |
| `329c635` | https://github.com/ronaldris21/ai-orchestration-projects/actions/runs/51556929649 | `7b1145915a91` |
| `f64182c` | https://github.com/ronaldris21/ai-orchestration-projects/actions/runs/51558801416 | `429c51e72224` |
| `2685cf9` | https://github.com/ronaldris21/ai-orchestration-projects/actions/runs/51560650523 | `b41fa09d8ceb` |
| `dcf7b8c` | https://github.com/ronaldris21/ai-orchestration-projects/actions/runs/51562686120 | `8c3416b505f4` |

## Security checks on the runs

- 7 runs, 14 attempts: 0 artifacts on every run and 0 caches (from the API).
- Nothing is uploaded, so there is no artifact to search for generated values: the ban on upload and cache actions plus the zero counts is the check. A workflow that uploads needs the value search of section 9 first.
- About 84,000 log lines: no 48-character hex string (the shape of the generated password), no local machine path, mail addresses only under `y.test` and `example.com`, no `alter role` statement.
- The public bootstrap password `bootstrap-<run id>` appears in the `docker create` lines, as designed; the generator replaces it before any stage runs.
- Postgres was bound to `127.0.0.1:54322` in all 28 database jobs.
- The logs are public and hold more than results: the Postgres container log is printed at job end, and a failing test can print its query and parameters. All of it here is test data.
- The `***` in the logs is the checkout token; it says nothing about the generated password. The absence of any 48-hex string does.

## Differences from the plan

- From the second commit on, the e2e browser step also prints `fc-match` for three font names, the locale and the zone (read-only).
- The first run counts as measured: every job started its stage.
- The plan's one refusal run of the env generator on the Mac was not done (instruction: the generator runs on the runner only). Its refusals are unit tested.
