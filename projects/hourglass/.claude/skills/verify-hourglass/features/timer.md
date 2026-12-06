# Timer

The timer bar at the top of the Time tracker starts and stops the user's one running timer, with a description and a billable flag. The server owns the running timer. The bar survives a reload and agrees with other tabs within 10 seconds. While a timer runs, the browser tab title shows the elapsed time. The start time can be moved back but not into the future.

## Sub-features

- `timer-start` starts a timer with a description and billable flag, from the `Start` button or Enter. **Mutating.**
- `timer-stop` stops it, saves the entry and resets the bar. A run under one second is discarded. **Mutating.**
- `timer-reload` keeps the timer running after a reload, with the server's start time. Read-only.
- `timer-tabs` keeps a second tab in step: a start or stop in one tab shows in the other on focus, or within 10 s. Read-only to observe.
- `timer-edit-description` saves description edits on a running timer, debounced and on blur. **Mutating.**
- `timer-billable` toggles the billable flag, idle or running. **Mutating** while running.
- `timer-start-edit` moves the running timer's start back and refuses a future start. **Mutating.**
- `timer-refused` rolls a start the server rejects (description over 3000 characters) back to idle with an error toast. Read-only in effect, because nothing is saved.
- `timer-single` keeps one running timer per user: starting a new one stops the old one. **Mutating.**

## How to get to it (user POV)

- Sidebar → `Time tracker` (`/tracker`). Logging in and `/` both land here.
- The bar is a region named `Timer`. It holds the `Description` field ("What are you working on?"), a `Billable` toggle, the elapsed time, and `Start` or `Stop`.
- While running, the elapsed time is a button, `Elapsed H:MM:SS. Edit start time`, that opens the `Edit start time` form.

## Driving it with hg

Preconditions:

- The build has the timer bar. `/tracker` has the `Timer` region. On a build without it, every `timer` command fails with `timer bar not on this build`.
- `HG_RUN` is set to your agent name (`../SKILL.md` → Launch). Recipes marked **writes** or **login** exit 2 without it. `timer state` runs without it.
- Signed in on a preview or :3100. `pnpm -s hg timer state` reports `running: false`.
- `D=docs/pr-shots/verify/timer`.

`timer-start`, `timer-reload` and `timer-stop`, with `timer state` before and after, ran with the merged driver on a preview of `aa5a3b3`. The outputs, screenshots and ARIA files are in `docs/pr-shots/verify/timer/` (`RUN-hg-aa5a3b3.md`). The other recipes below weren't part of that run. `timer` commands go to `/tracker` by themselves. The screenshots show the description field as a magenta block, because the driver masks input values, so read the description from the ARIA file.

- **Read state.** Run `pnpm -s hg timer state`. The JSON has `running`, `description` and `elapsed` (`H:MM:SS`), plus `url` and `workspace`. This is read-only.
- **Start (`timer-start`, writes).** Run `pnpm -s hg timer start --description "Verify run $R" --then screenshot --path $D/timer-start-running.png`. The JSON has `running: true` and the description.
- **Start by keyboard (`timer-start`, writes).** Run `pnpm -s hg goto /tracker --then fill --label "Description" --value "Client call" --submit`. `--submit` presses Enter, which starts the timer. The next `timer state` reports `running: true`.
- **Reload (`timer-reload`).** Wait 3 s or more, then run `pnpm -s hg reload --then timer state`. It still reports `running: true`, with `elapsed` of 3 s or more and the same description.
- **Second tab (`timer-tabs`, writes).** Run `pnpm -s hg timer state --session tab2`. The session must be logged in as the same user, via `login … --session tab2` or the sign-up form. It reports the same running timer. Then run `pnpm -s hg timer stop --session tab2`, and `pnpm -s hg timer state` in the first session reports `running: false`. This checks agreement on load. Live sync between two open pages isn't drivable, because each call is one page.
- **Stop (`timer-stop`, writes).** Run `pnpm -s hg timer stop --then screenshot --path $D/timer-stop-after.png`. The JSON has `running: false` and `elapsed` `0:00:00`. A fresh `timer state` agrees. The `Saved H:MM:SS.` toast exists only in that call's page.
- **Billable (`timer-billable`, writes).** Run `pnpm -s hg goto /tracker --then click --role button --name "Billable" --then snapshot --aria`. The `Billable` button's `[pressed]` state flips. While running, a `reload` keeps it.
- **Edit the description (`timer-edit-description`, writes).** While running, run `pnpm -s hg goto /tracker --then fill --label "Description" --value "Verify edited $R" --submit`. Enter saves it, and a fresh `timer state` reports the new description.
- **Refused start (`timer-refused`, writes).** Run `pnpm -s hg timer start --description "$(printf 'x%.0s' $(seq 3001))"`. The bar is optimistic, so the step can report `running: true` before the server refuses. A fresh `timer state` must report `running: false`. The `Description can be at most 3000 characters.` toast exists only in the first call.
- **One running timer (`timer-single`).** Start a timer in workspace A, switch to workspace B (`auth.md` → `auth-switch`), and `timer start` there. After you switch back, `timer state` in A reports `running: false`.
- **Not drivable with `hg` (`7c21884` through `257c5e2`):** `timer-start-edit`. The elapsed button's name, `Elapsed H:MM:SS. Edit start time`, changes every second, and `click` matches names exactly. Report it as not driven.

## Gotchas

- `fill --label "Description"` **without** `--submit` still writes while a timer runs: the bar autosaves the description 800 ms after typing stops, and on blur. That is why `hg` counts every `fill` as a write, so it is refused on :3200 and in customer workspaces, and it needs `HG_RUN`.
- A stop less than a second after the start saves nothing: the toast reads `Under a second: nothing was saved.` Don't count it as a lost entry.
- `timer start` waits only for the `Stop` button, and the bar shows `Stop` before the server confirms. Treat a fresh `timer state` as the truth.
- `timer start` fails with `timer already running`, and `timer stop` with `no timer running`. Read `timer state` first.
- If `/tracker` redirects elsewhere, a `timer` step fails with `the tracker redirected to <path>`. A missing session fails with `not logged in: run \`pnpm hg login\` first`.
- A timer running in one workspace is stopped when you start one in another. The single-timer rule is per user, not per workspace.
- Proof that a stop persisted is a fresh `timer state` reporting `running: false`. On builds with CLK-8 (`dev`), the `Time entries` region on `/tracker` also lists the saved entry. That list hasn't been driven with `hg` yet.
- The `Start time` field is `datetime-local` in the profile's time zone, not the machine's.
- Project and tag pickers on the bar come with CLK-14, and manual mode with CLK-10. They aren't on these builds. Report them as not built.
- On :3200, `timer start`, `timer stop`, `click --role button --name "Billable"` and every `fill` are refused with `production (:3200) is read-only for hg`. In a customer-named workspace on a preview or :3100, they fail with `customer workspace`. `timer state` is allowed everywhere. On :3200 it reads the bar as the server rendered it. The bar's background refresh is a POST, so `hg` blocks it there and lists it under the step's `blocked`. That is expected, not a failure.
