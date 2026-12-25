# Regression checklist (every release, on testing :3100)

QA runs this list after each `dev → testing` release, on the testing environment (http://localhost:3100), before `testing → main`. Run the whole list, not just the new ticket. Each row is one check. A failing row blocks the release and becomes a `bug` complaint that cites the row ID.

How to run:
- Read `/api/health` first and note the version (the git SHA) in the run log.
- Use the twin and sandbox logins from [`personas.md`](personas.md). Before CLK-18 deploys, sign up fresh `qa+<sha>@sandbox.hourglass.test` accounts. Never write in Brightline Studio, Nomad Dev or Kestrel Accounting.
- Use `pnpm hg` (CLK-34) once it's merged. Until then, drive the app by hand or with Playwright. Keep a screenshot for every failing row.
- **Skip** rows whose ticket isn't on `testing` yet, and write "n/a (CLK-N not released)". When a ticket reaches `testing` for the first time, its rows become mandatory.
- Target: under 15 minutes. If the list grows past that, the PM trims it to the paths customers use most.

Record each run as one line in `.ai-setup/regression.tsv`: date, SHA, pass/fail per section, failing row IDs.

## A. Platform (CLK-1, CLK-35)
| ID | Check | Pass when |
|---|---|---|
| A1 | `GET /api/health` | 200 with `status`, `env: testing`, `version` = the released SHA, `db: "ok"` |
| A2 | Open `/` signed out, then signed in (CLK-100) | signed out, the landing page with Log in and Sign up in its header and no console errors. Signed in, it opens `/tracker` |
| A3 | Sidebar | Time tracker, Calendar, Reports, Projects, Clients, Tags, Team and Settings all open a page, with no 404 or 500 |
| A4 | Narrow viewport (375 px) | the sidebar collapses behind the menu button, and nothing overflows horizontally |

## B. Auth, workspaces and roles (CLK-3)
| ID | Check | Pass when |
|---|---|---|
| B1 | Sign up a fresh account with a workspace name | you land in the app with that workspace, as owner |
| B2 | Log out, then log in | it works. A wrong password shows a generic error that doesn't say whether the email exists |
| B3 | Signed-out deep link to `/projects` | redirected to log in, and back to `/projects` after logging in |
| B4 | Team page as owner | invite link created. Signing up through it in a private window joins as `member` |
| B5 | As that member | the Team page has no role or remove controls. A crafted role-change call is refused |
| B6 | IDOR: Sandbox Alpha vs Sandbox Beta | Alpha's member list, clients and entries are never visible or editable from Beta. A forbidden ID returns "not found" |
| B7 | Team page as owner: change a member to Admin, then back to Member (CLK-43) | the role dropdown and the badge agree after each change, without a reload and after one |

## C. Catalog: clients, projects and tags (CLK-5, CLK-11, CLK-12, CLK-37)
| ID | Check | Pass when |
|---|---|---|
| C1 | Create a client, rename it, archive it, restore it | each step shows without a reload. Archived clients appear only under "Archived" |
| C2 | Duplicate client name, in different letter case | inline error, nothing created |
| C3 | Clients search, then switch the status filter within 250 ms | the filter sticks, and the URL keeps both `q` and `status` (CLK-37) |
| C4 | Create a project with a new client made inline, change its color, archive it | it appears in the right filter each time |
| C5 | Tag: add, rename, archive | works. Case-insensitive duplicates are refused |
| C6 | As a member | Clients, Projects and Tags are read-only, except that members can create tags |

## D. Time tracking (CLK-4, CLK-6, CLK-7, CLK-8)
| ID | Check | Pass when |
|---|---|---|
| D1 | Start a timer with a description, wait 5 s, reload | still running, elapsed ≥ 5 s, and the tab title shows `▶` |
| D2 | Second tab | shows the same running timer. Stopping it in tab 2 shows as stopped in tab 1 after focus |
| D3 | Start timer B while A runs | exactly one running entry, and A ended at B's start instant |
| D4 | Set the running timer's start 30 min earlier, then try a start in the future | elapsed jumps by 30 min. The future start is refused inline |
| D5 | Entry list | the new entries are under "Today". Day and week totals equal the sum of the rows to the second |
| D6 | An entry crossing midnight | listed under its start day, with `+1` on the end time |
| D7 | Change the profile time zone | displayed times shift, and durations and totals don't change |
| D8 | Start, wait 1 s, Stop, reload at once (also with the stop response delayed 1 s) | the bar is idle and the entry is in the list, with no second reload (CLK-46) |
| D9 | At the address people open (not another name of the same server), start a timer and press Stop once (CLK-354) | it stops, with no error |

## E. Theme (CLK-31)
| ID | Check | Pass when |
|---|---|---|
| E1 | Toggle Dark, reload | dark with no white flash. Login and tracker pages are readable |
| E2 | System mode with the OS set to dark | follows the OS live |

## F. Release safety (CLK-2, CLK-32, CLK-36)
| ID | Check | Pass when |
|---|---|---|
| F1 | `pnpm pipeline status` | testing and production are healthy, and testing runs the released SHA |
| F2 | Migrations | `pnpm pipeline ci`'s migrations stage passed on the release commit, and the rehearsal on a copy of production passed in the deploy log |
| F3 | A preview older than 2 h survives a CI run | its database is still there (CLK-32) |
| F4 | `docker exec clockify-app-test-1 printenv APP_URL BETTER_AUTH_URL` (CLK-354) | both are the address people open, scheme included: Stop is refused from any other origin |

Sources: [`feature-map.md`](feature-map.md), [`client-test-plans.md`](client-test-plans.md), and the acceptance criteria of the tickets named in each section header. The PM adds a section when a new area ships, and removes rows that a test in `pnpm pipeline ci` already covers.
