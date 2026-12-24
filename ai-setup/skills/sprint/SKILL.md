---
name: sprint
description: "Owner only: turn sprint mode on for more builders until a date, see its status, or turn it off."
disable-model-invocation: true
argument-hint: "on <builders> --until YYYY-MM-DD | status | off"
allowed-tools: Bash("${CLAUDE_PLUGIN_ROOT}/bin/ai-sprint" *)
---

!`"${CLAUDE_PLUGIN_ROOT}/bin/ai-sprint" $ARGUMENTS`

The command above already ran. Give the owner its output as it is. Do not run `on` or `off` yourself.

## What it does
- `ai-assign` uses `<builders>` as the cap until the end of `--until` (at most 14 days away). Running builders are never stopped, and a `.state/max-builders` lowered during the sprint is ignored until `off`. The orchestrator still starts no new builder while unmerged tickets (`in-review`, `changes-requested`, `verified`) number `maxBuilders` or more, so through it a sprint adds none past that.
- `on` refuses, listing every reason, unless: swap used is below 25% of RAM; 1-min load is below 2 x cores; `origin/dev` (as last fetched) has a green CI record; ready tickets are at least 3 x builders; no sev-1 is open; builders are above the normal cap.
- Trips, which stay until the owner's next `on`: `dev` red for 60 min; a commit that landed since arming reverted on `dev` (a revert without git's "This reverts commit" line is not seen). A trip adds a `human-required/open/` file and notifies the owner.
- Lowers the cap while it lasts: `dev` red for under 60 min; swap above 37.5% of RAM or unreadable; an open sev-1; the dev URL (`devHealthUrl`) more than 15 min behind `dev`.
- At the sprint cap, `ai-assign` refuses a new ticket whose `touches:` is empty or overlaps one in progress, and any new ticket while unreviewed PRs exceed 2 x ceil(builders / 3).
- Nothing watches in the background: signals are read when `ai-assign` or `ai-sprint check` runs, and neither fetches.

## Who can arm it
Only the owner is meant to type `on`. **Accepted risk:** agents run as the owner's user, so no local check can fully prevent arming.
`ai-guard` denies agents these: skill args other than empty, `status` or `off`; `ai-sprint on`, `/ai-setup:sprint on` or `on <n> --until` in a shell command; a Write, Edit or NotebookEdit of the state file; and a redirect or a usual write command (`rm`, `mv`, `cp`, `tee`, ...) naming it or the `.ai-setup/.state` folder. It is not a sandbox and sees only Skill, Bash and file tool calls: a script that writes the state file still arms it, with no notification. Such a state still shows in each new session's first lines.

## The normal cap
`on` stores the normal cap: `.state/max-builders` on this machine, else `maxBuilders`. While the state file exists, the cap outside sprint mode is the lower of the stored one and today's, also after `off`, expiry or a trip. To raise it, the owner deletes `<project>/.ai-setup/.state/sprint.json` in their own terminal.

## Before the first `on`
- The nightly CI is installed. Without it, in practice only a revert trips the switch: most merges have no CI record of their own.
- The installed plugin is up to date, and `maxBuilders` is back at its normal value.
- `devHealthUrl` is in the main checkout's config; without it the dev URL check is off.

## What the protection does not cover
`ai-assign` starts `ai-sprint` with only `PATH`, `HOME` and `AI_SETUP_NTFY_TOPIC`, so `NODE_*` and proxy variables do not reach it, and both read state, tickets and config from the main checkout whatever `AI_SETUP_*` and `GIT_*` say. Not covered: a faked `PATH`; and a direct `ai-sprint check` or `status`, including the SessionStart line, still honours `NODE_OPTIONS` and `NODE_USE_ENV_PROXY`.
