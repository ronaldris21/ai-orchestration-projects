# Cloud CI trial (CLK-251, repeated as CLK-278)

## 1. Verdict

Two trials. Sections 2 to 10 are the first one (CLK-251, 2026-12-24) as measured then; section 11 is the second (CLK-278, 2026-12-25).

**Second trial: NO-GO**, by the letter of the rule set before the first trial; the rule is not loosened after seeing the data. Two conditions fail:

- **(a), "a named fix that edits no test".** CLK-118 fixed the workspace-name failure on batch 10 and 11 and also edited `timer-everywhere.spec.ts`. The edit is harmless (the reference button "Help" became "Theme"; the failing `> 40` assertion is unchanged), but the rule has no exception for it. CLK-395 likewise added assertions to the 375 px test it fixed.
- **(d), a control covers the stage.** None covers integration, lint or quality (nor typecheck or build). Counting only the stages with a control (unit, e2e), local slot time falls 25.8% (27.1% with typecheck), under the bar of 30%. The approved plan of this trial (rev 2) also counted "agrees, no control", which gives 30.7% and 31.8%: on slot time, that reading would have been a GO.

**What the trial did show:** 0 of 10 failures in the integration files that run in the cloud (first trial 6 of 10; the deploy, seed and loopback files stay local), e2e 3 of 3 on the newest commit, rounds 1 and 2 the same test by test on the 5 green commits, and no failure without a known cause, though two causes are inferred, not proven: the fallback font behind the three layout failures, and that of `calendar.spec.ts:321`. e2e failed 8 of 11 attempts (10 of 10), all on the 4 commits that lack a fix the fifth has. No test flaked on the 5 green commits; 4 did on the two older controls, which lack the race fixes. The type check fails on the two newest commits every time (CLK-429, in review, not on dev).

**Limits:**

- Even rev 2's reading is thin: on the median commit (batch 12) the margin is 5.7 s of local time.
- The 375 px fix rests on 3 attempts on 1 commit (failure rate 0-71%), and 10 clean integration attempts still allow 31%.
- Pictures (the visual tests) are not covered.
- Local e2e ran browser revision 1243, the runner 1255.
- One run at a time, all in one morning.

**What would settle it** (a proposal to the owner, not started): a third short trial after the release, on three newer commits that all contain CLK-118, CLK-395 and CLK-429, twice each, plus three controls twice each, one that breaks a unit test, one an e2e test and one an integration test: 12 runs, about an hour and a half, free. **It could still end in a NO-GO on time.** With unit, e2e and integration all counted, slot time falls 27.9% at the median of this trial's five commits, under the bar of 30%; only the newest commit (32.7%) and batch 10, whose deploy tests were skipped (49.0%), are above it. So first compute the figure from the local records of the three new commits, and don't run the trial if the median is under 30%. Lint and quality would still have no control and so would not count. Merging and local CI do not change, and any phase on real PRs still needs the owner's answer on outside contributors (section 7).

**First trial: NO-GO**, 7 commits, 14 attempts. typecheck, lint, quality, unit and build agreed with the local record wherever one exists; integration failed 6 of 10 attempts and e2e 10 of 10 on the 5 green commits; local slot time would have fallen about 5%, not 30%.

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

## 11. Second trial (CLK-278, 2026-12-25)

Same security rules, method and GO rule as the first trial; free `ubuntu-24.04` runners only, and the repository was confirmed public before each push that started a run. One push per run instead of a rerun, in two rounds, so two attempts on one commit are about an hour apart. 15 runs: 5 commits with a local record twice, the two controls twice, and the first commit once more because run 1's integration job did not count (11.7).

### 11.1 Targets

FIX is the head of batch 15 (same tree as dev `8a14c39db20bfca56f421e40bc5662c2c9cccc68`), the first commit with the 375 px fix (CLK-395).

| target | commit | base of the local run | local record | fixes it lacks |
|---|---|---|---|---|
| FIX | `2e5661d626a224b8c77dd896bebdf706918be9b0` | `3d1d12ca349c2d60b4a381d0ba5b745787c6cedb` | green, 845 s | none |
| batch 13 | `ef4a49aa3fa24adf32b96deb80ce0ebfb830cd0d` | `a67c05faf81762717d70b9764b73050646e7944e` | green, 763 s | CLK-395 |
| batch 12 | `9bd33e6d5c6926d64c9a4785dd74f75bce791bc9` | `c77335112e9ce3796183dda505a2e8077c26ca75` | green, 773 s | CLK-395 |
| batch 11 | `a3946860758d6a3428ba3f2d0517f0873e7088e5` | `51d3fecd9937a18a60313d546246d707e5f56bc5` | green, 853 s | CLK-395, CLK-118 |
| batch 10 | `c27b7d63e4bc8646f48889a8817bb6f60f18f478` | `9a38c37cc25c66f72b4c9449856dcaeffa2da3c5` | green, 346 s, deploy tests skipped | CLK-395, CLK-118 |
| control | `2685cf9867edd1e1dd62a69e4f05cbd09df6d172` | `c1d5f9578c48af2ec56505a8f4228153053dbe7b` | red in unit | most of them |
| control | `dcf7b8c1ec2a06c3af638e6950baebb1a5d122c9` | `405113049344355f0df00043fee74114dabf30ca` | red in e2e | most of them |

### 11.2 Both trials per stage

Failures are attempts whose stage step failed, on the 5 green commits of each trial. Intervals are two-sided 95% Clopper-Pearson for both trials, so the first trial's differ from section 2, which gave a Wilson interval (31-83%), a one-sided bound (above 74%) and about 19% for 14 attempts. Stage seconds are the median and range over every attempt, controls included.

| stage | first trial: failed | interval | stage s, p50, range | second trial: failed | interval | stage s, p50, range | cause in the second |
|---|---|---|---|---|---|---|---|
| typecheck | 0 of 10 | 0-31% | 9, 7-13 | 5 of 11 | 17-77% | 12, 7-18 | CLK-429, FIX and batch 13 |
| lint | 0 of 10 | 0-31% | 10, 8-15 | 0 of 11 | 0-28% | 12, 9-16 | - |
| quality | 0 of 10 | 0-31% | 8, 6-10 | 0 of 11 | 0-28% | 9, 6-13 | - |
| unit | 0 of 10 | 0-31% | 38, 25-47 | 0 of 11 | 0-28% | 50, 29-92 | - |
| build | 0 of 10 | 0-31% | 19, 16-26 | 0 of 11 | 0-28% | 21, 16-33 | - |
| integration (partial) | 6 of 10 | 26-88% | 72, 52-94 | 0 of 10 | 0-31% | 79, 63-107 | - |
| e2e | 10 of 10 | 69-100% | 179, 164-219 | 8 of 11 | 39-94% | 271, 153-460 | missing fixes on batch 10-13 (11.4) |

- On FIX, the only commit with every fix: e2e 0 of 3 (0-71%), integration 0 of 2 (0-84%).
- The first trial's integration and these are both partial: the deploy, seed and loopback files stay local.
- lint, quality and build never failed in any of this trial's 15 attempts, controls included, which is 0-22%; the table uses green commits only, so both trials are counted alike.

**Flakes.** A flake is a test that both passed and failed on the same code. e2e and integration are compared test by test between runs of one commit, the other stages by result and counts. Playwright retries are 0.

| | second trial | first trial, same definition |
|---|---|---|
| green commits, integration attempts with a flaky test | 0 of 10 (0-31%) | 5 of 10 (19-81%) |
| green commits, e2e attempts with a flaky test | 0 of 11 (0-28%) | 5 of 10 (19-81%) |
| green commits, distinct flaky tests | none | 7 |

The three layout failures on older commits failed every time, so they are not flakes. On the two controls, which lack the race fixes, 4 tests flaked: `login-ceiling.test.ts` test 7 and `calendar.spec.ts:119` on `2685cf9`, and `login-ceiling.test.ts` test 3 and `calendar.spec.ts:321` ("the editor changes the times", a 30 s click timeout) on `dcf7b8c`. FIX has the fixes for all four (CLK-239 for `login-ceiling`; CLK-324's wait for the element to show, and CLK-329's wait for the calendar to open, for `calendar.spec.ts:119`; CLK-329 for `:321`, a cause inferred from the timeout) and passed them in every run. That is worth noting: the runner does hit these races, so the clean green commits are evidence for the fixes.

### 11.3 Runs

A cloud cell is `stage command / whole job` in seconds; a local cell is the stage. `FAIL n` is n failing tests (the type check counts no tests). Total is run created to last job completed, which includes the wait for the first job; the first trial counted from the first job's creation. Queue here is job start minus the end of the `target` job, for the longest-waiting stage job; it includes GitHub's scheduling of the job.

| target | run | typecheck | lint | quality | unit | build | integration | e2e | total | max queue |
|---|---|---|---|---|---|---|---|---|---|---|
| FIX `2e5661d` | local | 2 | 9 | 6 | 32 | 9 | 44 | 229 | 845 | |
| | 1 | **FAIL** 15/31 | 13/37 | 9/34 | 79/102 | 22/45 | not counted (75/125) | 382/455 | 472 | 3 |
| | 2 | **FAIL** 16/33 | 14/38 | 13/34 | 69/96 | 23/49 | 107/141 | 433/510 | 528 | 2 |
| | 9 | **FAIL** 18/40 | 12/26 | 8/34 | 92/116 | 33/50 | 73/108 | 460/537 | 555 | 3 |
| batch 13 `ef4a49a` | local | 10 | 11 | 6 | 28 | 13 | 44 | 168 | 763 | |
| | 3 | **FAIL** 12/37 | 11/25 | 12/46 | 72/94 | 21/48 | 102/133 | **FAIL 1** 285/350 | 371 | 3 |
| | 10 | **FAIL** 10/22 | 13/29 | 8/43 | 50/73 | 25/39 | 105/138 | **FAIL 1** 271/356 | 376 | 3 |
| batch 12 `9bd33e6` | local | 3 | 15 | 7 | 33 | 5 | 44 | 167 | 773 | |
| | 4 | 10/24 | 16/36 | 11/38 | 52/73 | 18/33 | 95/124 | **FAIL 1** 285/345 | 361 | 3 |
| | 11 | 13/30 | 13/28 | 8/29 | 44/73 | 31/50 | 79/115 | **FAIL 1** 269/325 | 346 | 2 |
| batch 11 `a394686` | local | 14 | 14 | 11 | 43 | 12 | 44 | 173 | 853 | |
| | 7 | 16/31 | 16/33 | 10/31 | 51/74 | 21/34 | 92/127 | **FAIL 3** 239/298 | 313 | 3 |
| | 12 | 15/33 | 10/34 | 7/27 | 63/93 | 21/43 | 68/97 | **FAIL 3** 271/343 | 366 | 3 |
| batch 10 `c27b7d6` | local | 2 | 7 | 5 | 24 | 12 | 31 | 143 | 346 | |
| | 8 | 12/32 | 11/37 | 10/32 | 45/72 | 28/44 | 89/127 | **FAIL 3** 299/380 | 396 | 3 |
| | 13 | 11/35 | 11/33 | 11/31 | 40/62 | 30/43 | 66/108 | **FAIL 3** 263/334 | 350 | 2 |
| `2685cf9` (control) | local | 7 | 7 | 5 | **FAIL** 17 | - | - | - | 39 | |
| | 5 | 8/30 | 9/31 | 7/31 | **FAIL 1** 29/52 | 20/34 | **FAIL 1** 73/107 | **FAIL 3** 153/208 | 223 | 3 |
| | 14 | 12/27 | 9/28 | 6/38 | **FAIL 1** 38/59 | 17/41 | 66/98 | **FAIL 2** 215/282 | 306 | 3 |
| `dcf7b8c` (control) | local | 3 | 7 | 5 | 28 | 15 | 470 | **FAIL** 129 | 664 | |
| | 6 | 7/26 | 13/31 | 9/33 | 29/54 | 17/43 | **FAIL 1** 79/120 | **FAIL 4** 220/296 | 318 | 8 |
| | 15 | 9/34 | 12/32 | 8/32 | 39/62 | 16/40 | 63/92 | **FAIL 5** 239/312 | 327 | 2 |

- Totals: p50 361 s over all 15 runs and 371 s over those of the green commits, range 223-555 s. Local records of the 5 green commits: 346 s with the deploy tests skipped, 763-853 s with them. These are not like for like: the local run also does migrations, audit, visual and the deploy files.
- Queue: p90 3 s, max 8 s over 120 jobs (stage jobs from the end of `target`, the `target` job from run creation).
- e2e is slower on the runner than on the Mac: on FIX 382-460 s against 229 s. It is the longest job of every run.
- Counts: on the 5 green commits the unit and e2e totals equal the local log, and integration ran the same tests, file by file and name by name, as the local log minus `seed.test.ts` and `db-url-loopback.test.ts` (899, 876, 839, 771 and 733 on FIX and batch 13 to 10).
- Controls: both failed on their named tests in both rounds, `2685cf9` in `no-guessed-ports.test.ts` and `dcf7b8c` in `manual-entry.spec.ts:57`, `:75` and `:114`.

### 11.4 Every disagreement

| what | where | what the log shows | cause and ticket |
|---|---|---|---|
| typecheck | FIX (3 of 3), batch 13 (2 of 2) | 18 `error TS2307: Cannot find module '@/app/(marketing)/shots/….webp'` in `src/config/landing.ts` | `next-env.d.ts` is git-ignored and written by Next.js, so a fresh checkout has no types for the image imports that came with CLK-100 in batch 13. A local slot keeps the file from an earlier run. CLK-429, in review, not on dev. The step was not changed. Not a flake and not the runner's fault |
| `reports-weekly.spec.ts:167`, 375 px | batch 10 to 13, 8 of 8 | viewport ratio expected 1, received 0.9980010986328125, the value of the first trial | fixed by CLK-395's new grid: passes on FIX 3 of 3. So CLK-395 did fix it on Linux |
| `tracker-mobile-row.spec.ts:83`, 320 px | batch 10 and 11, 4 of 4 | scrollWidth expected <= 320, received 330 | CLK-118 removed two top-bar buttons; passes on batch 12, 13 and FIX |
| `timer-everywhere.spec.ts:321`, "in the switcher" (new in this trial) | batch 10 and 11, 4 of 4 | workspace name width expected > 40, received 39.5625, at 768 px | same crowded top bar: passes on batch 12, 13 and FIX, which have CLK-118. That CLK-118 is the fix is read from those passes and its diff, not from a run of CLK-118 alone |
| integration, run 1 only | FIX | `seed.test.ts` suite failed, `db-url-loopback.test.ts` 1 failed | the workflow's own fault (11.7), not counted |

The three layout failures pass on the Mac and repeat to the same value on the runner. The fallback font is the likely reason, as in the first trial; these runs did not test it.

On the controls, stages after the one that failed locally have no local record, so nothing there is a disagreement. What failed there: `login-ceiling.test.ts` (test 7 on `2685cf9`, test 3 on `dcf7b8c`; CLK-239), `calendar.spec.ts:119` on `2685cf9` (null box; CLK-324 waits for the element to show, and CLK-329 for the calendar to open), `reports-states.spec.ts:177` on `2685cf9` (CLK-239), the 320 px tracker row on both (CLK-118), and `calendar.spec.ts:321` once on `dcf7b8c` (30 s click timeout; FIX waits first, CLK-329).

### 11.5 Go or no-go per stage

A stage is GO when (a) every attempt on the green commits agrees with the local record, or the difference has a cause shown in the log and a ticket that fixes it without editing a test, (b) both attempts on a commit agree, (c) test counts match with no extra skips, and (d) a control that covers it fails on the same tests.

| stage | a | b | c | d | result |
|---|---|---|---|---|---|
| typecheck | yes, by CLK-429 (in review, not on dev) | yes | n/a | no control | agrees, no control: fails (d) |
| lint, quality, build | yes | yes | n/a, same output | no control | agrees, no control: fails (d) |
| unit | yes | yes | yes | yes, `2685cf9` | GO |
| integration (partial) | yes | yes | yes | no control covers it | agrees, no control: fails (d) |
| e2e | **no**, CLK-118 edited a test it fixed | yes | yes | yes, `dcf7b8c` | **NO-GO** |

**The type check, openly.** It fails on FIX (all 3 runs) and batch 13 (both), so from batch 13 on every cloud run is red there today. It meets rule (a) as written: the log shows the cause, and CLK-429 is a ticket that fixes it without editing a test. But CLK-429 is in review, not on dev, and no runner has seen its fix. The verdict does not depend on this.

**e2e and rule (a).** CLK-118 is a product change that removed two dead top-bar buttons. It also changed one locator in the test that fails on batch 10 and 11 (`Help` to `Theme`, because `Help` no longer exists). The assertion that fails there, the workspace name's width, is unchanged, so the edit is harmless, but the rule has no exception for it. CLK-395 also edited the 375 px test it fixed: it only added assertions (the days shown and the scroll hints), and the failing one is unchanged.

**Overall: NO-GO.** Met: total p50 6.0 min (bar 10) and queue p90 3 s (bar 60). Failed: (a) for e2e, and (d) for integration, lint, quality, typecheck and build, which leaves local slot time under 30% (11.6). Each of the two fails on its own; with both applied only unit counts, 4.3% (5.0% with typecheck).

### 11.6 Local slot time that would move

Share of each local run's wall time, from its record. Integration moves all but `seed.test.ts`, taken as 28 s of the stage (the plan's figure).

| stages moved | FIX | batch 13 | batch 12 | batch 11 | batch 10 | median |
|---|---|---|---|---|---|---|
| rev 2: lint, quality, unit, integration, e2e (type check stays) | 34.5% | 30.1% | 30.7% | 30.1% | 52.6% | 30.7% |
| rev 2: the same plus typecheck | 34.8% | 31.4% | 31.1% | 31.8% | 53.3% | 31.8% |
| **with a control: unit, e2e** | 30.8% | 25.7% | 25.8% | 25.3% | 48.1% | **25.8%** |
| **with a control, plus typecheck** | 31.1% | 27.1% | 26.2% | 27.0% | 48.8% | **27.1%** |
| typecheck, lint, quality, unit, e2e (no integration) | 32.9% | 29.3% | 29.0% | 30.0% | 52.4% | 29.98% |
| lint, quality, unit, e2e | 32.6% | 28.0% | 28.7% | 28.3% | 51.6% | 28.7% |
| lint, quality, unit, integration (no e2e) | 7.5% | 8.0% | 9.2% | 9.8% | 11.3% | 9.2% |

With each commit's own measured `seed.test.ts` time (24-35 s) instead of 28 s, the first two rows have medians of 30.8% and 31.4%. These are upper estimates: they assume the local run gets no new setup cost and that nothing else waits on a moved stage. build stays local for the visual stage.

By the letter of (d) only the stages with a control count: 25.8% (27.1% with typecheck), under the bar. Under rev 2's reading (the first two rows) the bar is met, but barely: on the median commit (batch 12) the margin is 5.7 s, so it goes under 30% if what stays of the local integration stage takes more than 33.7 s. The tests of `seed.test.ts` alone took 27.4 s there; database setup and import were not measured. Without integration or without e2e that reading fails too.

### 11.7 Changes to the workflow

Restored from `8dff1a84ab0530ad4fc24e79f282d5626a93862a`; `runner-env.ts` and its test are byte-identical, and the target list holds the 7 lines of 11.1. Besides the planned lines, one change was made after run 1, logged in the ticket before it was made.

**Why run 1's integration job does not count.** Since batch 10, `vitest.config.ts` gives the integration project its own `exclude` list, and with it the command line's `--exclude` flags no longer exclude anything (vitest 5.1.2; `vitest list --filesOnly` on the Mac shows 64 files with the flags, 62 with a file list). So run 1 also ran `seed.test.ts` (38 tests skipped after its setup failed) and `db-url-loopback.test.ts` (1 failed), which need the development env file. The other 899 tests passed. The step now passes the list of files. No test, timeout or worker count changed, and the type check step was left as it was.

The list against the local run, per target, compared by test file and test name (the local log without `seed.test.ts` and `db-url-loopback.test.ts`):

| target | local files / tests | cloud files / tests | only local | only cloud |
|---|---|---|---|---|
| FIX (runs 2 and 9) | 62 / 899 | 62 / 899 | 0 | 0 |
| batch 13 | 61 / 876 | 61 / 876 | 0 | 0 |
| batch 12 | 59 / 839 | 59 / 839 | 0 | 0 |
| batch 11 | 58 / 771 | 58 / 771 | 0 | 0 |
| batch 10 | 56 / 733 | 56 / 733 | 0 | 0 |
| `dcf7b8c` | 44 / 520 | 44 / 520 | 0 | 0 |
| `2685cf9` | no local integration record | 42 / 482 | - | - |

The diff is that of the last pushed workflow. Each run changed only `TARGET_SHA` and `ATTEMPT`.

```diff
--- a/.github/workflows/hourglass-ci.yml
+++ b/.github/workflows/hourglass-ci.yml
@@ -1,15 +1,16 @@
-# CLK-251 trial. Runs commits that already have a local CI record on GitHub-hosted runners, to compare the two.
+# CLK-278 trial (repeat of CLK-251). Runs commits that already have a local CI record on GitHub-hosted runners, to compare the two.
 # No merge gate reads it. Logs are public. Report: projects/hourglass/docs/audits/cloud-ci-trial.md
 # `repo/` is the commit under test; `trial/` is this workflow's own commit (target list, env generator).
 name: hourglass-ci-trial
 on:
   push:
-    branches: [t/CLK-251-cloud-ci-trial]
+    branches: [trial/CLK-278-cloud-ci]
     paths: [.github/workflows/hourglass-ci.yml, .github/hourglass-ci-targets.txt, "projects/hourglass/scripts/ci/**"]
 permissions: { contents: read }
 concurrency: { group: "hourglass-ci-${{ github.ref }}", cancel-in-progress: true }
 env:
   TARGET_SHA: dcf7b8c1ec2a06c3af638e6950baebb1a5d122c9
+  ATTEMPT: "2"
   CI: "1"
   NO_COLOR: "1"
   NEXT_TELEMETRY_DISABLED: "1"
@@ -34,7 +35,7 @@ jobs:
           for s in "$TARGET_SHA" "$base"; do
             [ -n "$(git branch -r --contains "$s" 2>/dev/null)" ] || { echo "$s is not on a branch of this repo"; exit 1; }
           done
-          echo "target $TARGET_SHA base $base"
+          echo "target $TARGET_SHA base $base attempt $ATTEMPT"
           printf 'sha=%s\nbase=%s\n' "$TARGET_SHA" "$base" >> "$GITHUB_OUTPUT"
 
   typecheck:
@@ -167,11 +168,11 @@ jobs:
         run: node trial/projects/hourglass/scripts/ci/runner-env.ts repo/projects/hourglass
       - name: stage
         working-directory: repo/projects/hourglass
-        run: >-
-          pnpm test:integration
-          --exclude 'tests/integration/deploy-*.test.ts'
-          --exclude tests/integration/seed.test.ts
-          --exclude tests/integration/db-url-loopback.test.ts
+        # A file list, not --exclude: a project-level exclude in vitest.config.ts replaces the command line's.
+        run: |
+          files=$(find tests/integration -name '*.test.ts' ! -name 'deploy-*' ! -path tests/integration/seed.test.ts ! -path tests/integration/db-url-loopback.test.ts | sort)
+          echo "integration files listed: $(printf '%s\n' "$files" | wc -l)"
+          pnpm test:integration $files
 
   e2e:
     needs: target
@@ -216,6 +217,8 @@ jobs:
           pnpm exec playwright install --with-deps --only-shell chromium
           shells=$(find "$HOME/.cache/ms-playwright" -type f -name chrome-headless-shell)
           [ "$(printf '%s\n' "$shells" | grep -c .)" = 1 ] || { echo "expected exactly one headless shell"; exit 1; }
+          [[ "$shells" == */chromium_headless_shell-1255/* ]] || { echo "not the pinned revision 1255: $shells"; exit 1; }
+          echo "headless shell: $shells"; "$shells" --version
           echo "PW_EXECUTABLE_PATH=$shells" >> "$GITHUB_ENV"
           # Diagnostics only: what the app's system fonts resolve to here, and the locale and zone.
           fc-match system-ui; fc-match ui-sans-serif; fc-match sans-serif
```

### 11.8 Not measured

- Anything local only (section 4), now also the `audit` stage; the deploy tests are their own vitest project.
- A CLK-429 fix on a runner.
- Whether local e2e would differ with the pinned browser: the Mac still runs headless shell 1243 (CLK-325), the runner 1255 (Chrome 159.0.8154.6, checked in every e2e job).
- The font cause of the three layout failures: the logs show the sizes, not the fonts' part in them.
- On batch 10 to 13 a green e2e does not cover the sideways overflow inside `<main>` at 320 px on /clients, /tags and /timesheet (CLK-326). On FIX a test covers it and passed.
- Load: all 15 runs fall within two hours of one morning, one at a time, on a holiday. No concurrent runs, no other day.
- Caches and artifacts were not counted from the API this time (not an allowed command); the workflow has no action or step that writes either.
- Fork pull requests, caching, sharding.

### 11.9 Security checks and run links

The by-hand check of the first trial passed on every pushed workflow. In the logs of all 15 runs: no 48-character hex string, Postgres on `127.0.0.1:54322` in every database job, `git rev-parse HEAD` equal to the target in every job that checks it out. The trial branch was switched off and deleted at 08:10:50Z; dev never had the workflow. Run logs stay public.

| run | target | attempt | run link | workflow commit |
|---|---|---|---|---|
| 1 | FIX | 1 | https://github.com/ronaldris21/ai-orchestration-projects/actions/runs/51738138447 | `2711d16333e2` |
| 2 | FIX | 1 | https://github.com/ronaldris21/ai-orchestration-projects/actions/runs/51739534312 | `2efabbda4721` |
| 3 | batch 13 | 1 | https://github.com/ronaldris21/ai-orchestration-projects/actions/runs/51740897517 | `47212fbfef26` |
| 4 | batch 12 | 1 | https://github.com/ronaldris21/ai-orchestration-projects/actions/runs/51742022317 | `00522696df64` |
| 5 | `2685cf9` | 1 | https://github.com/ronaldris21/ai-orchestration-projects/actions/runs/51742877613 | `89044912d8ff` |
| 6 | `dcf7b8c` | 1 | https://github.com/ronaldris21/ai-orchestration-projects/actions/runs/51743781047 | `026e2136b837` |
| 7 | batch 11 | 1 | https://github.com/ronaldris21/ai-orchestration-projects/actions/runs/51744658492 | `47637b83784a` |
| 8 | batch 10 | 1 | https://github.com/ronaldris21/ai-orchestration-projects/actions/runs/51745492517 | `06c5e418fc3d` |
| 9 | FIX | 2 | https://github.com/ronaldris21/ai-orchestration-projects/actions/runs/51746523229 | `ac64a50e4892` |
| 10 | batch 13 | 2 | https://github.com/ronaldris21/ai-orchestration-projects/actions/runs/51747901227 | `2ed1401774eb` |
| 11 | batch 12 | 2 | https://github.com/ronaldris21/ai-orchestration-projects/actions/runs/51748776104 | `bee4ee20c290` |
| 12 | batch 11 | 2 | https://github.com/ronaldris21/ai-orchestration-projects/actions/runs/51749568830 | `b4c166e2f7d7` |
| 13 | batch 10 | 2 | https://github.com/ronaldris21/ai-orchestration-projects/actions/runs/51750464315 | `60326f6667b0` |
| 14 | `2685cf9` | 2 | https://github.com/ronaldris21/ai-orchestration-projects/actions/runs/51751384200 | `14c0ee87e16c` |
| 15 | `dcf7b8c` | 2 | https://github.com/ronaldris21/ai-orchestration-projects/actions/runs/51752214459 | `187c90696428` |
