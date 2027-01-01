# Local ticket format

One file per ticket: `AI_SETUP_TICKETS/<ID>-<slug>.md`. IDs are `<PREFIX>-<n>`, using `ticketPrefix` from the
project config (for example `CLK-12`). Only the PM creates files. It takes the number from `bin/ai-next-id <tickets-dir> [slug]`, which allocates
under a lock and creates the stub `<ID>-<slug>.md`; write the ticket over that file. Never use "highest + 1".
An old plan or draft kept in `archive/` is named `<ID>-<slug>-superseded-<date>.md`; `ai-ticket-check` does not count it as holding the ID.

```markdown
---
id: CLK-12
title: Running timer survives page reload
status: ready            # ready | in-progress | in-review | testing | changes-requested | verified | blocked | done | rejected
type: feature            # feature | bug | security | chore
sev:                     # 1 | 2 | 3, for bugs and security only
priority: 2              # 1 = next, 2 = soon, 3 = later
milestone: M1
assignee:                # session name, set by the orchestrator
branch:                  # t/CLK-12-timer-reload, set by the builder
source:                  # complaint file name, if any
parent:                  # epic or parent ticket ID, if this is a subtask or review follow-up
depends_on:              # [CLK-7] tickets whose code this one needs; empty = can run in parallel
                         # blocked = its work is done or approved but it waits on a depends_on ticket;
                         # the log names the blocker and the status to return to when it lands
touches:                 # files it changes, e.g. src/server/tags.ts, docs/; overlap = don't run in parallel
risk:                    # high when this, touches or the diff matches riskPaths on origin/dev (bin/ai-risk); high = plan approved before code. Without one, ai-assign also refuses an empty or vague touches:
size-exception:          # reason, if a high-risk diff must exceed 400 non-test lines
ui:                      # true when what is on screen changes, else false; false on a UI path in touches needs a reason on the same line
---

## Story
As a freelancer, I want my running timer to keep going when I reload or close the tab, so that I never lose tracked time.

## Acceptance criteria
- [ ] Start a timer, reload: the same timer is still running with the correct elapsed time.
- [ ] Start a timer in tab A, open tab B: B shows it running and can stop it.

## Notes
Out of scope: offline mode.

## Log
- 2026-12-05T22:10Z · pm · created from owner request.
```

Where config.json sets `"uiScenes": true`, a `ready` ticket with `ui: true` needs a `## Scenes` section: paste `templates/ui-scenes.md`, check with `ai-ticket-check --scenes <file>`.

Changing status: update `status` in the frontmatter **and** append a log line in the same edit. The log is append-only. A log line starts with the time in UTC, as `date -u +%Y-%m-%dT%H:%MZ` prints it.
Find tickets with `grep -l '^status: ready' "$AI_SETUP_TICKETS"/*.md`.
