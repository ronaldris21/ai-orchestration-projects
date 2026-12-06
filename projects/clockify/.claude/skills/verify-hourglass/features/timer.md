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

- The build has the timer bar. `/tracker` has the `Timer` region. On a build without it, every `timer` command fails with `timer bar not on this build` (seen on `cffdc88`).
- Signed in on a preview, on :3100, or in a sandbox workspace. `pnpm -s hg timer state` reports `running: false`.
- `D=docs/pr-shots/verify/timer`.

`timer` commands go to `/tracker` by themselves, so you don't need to navigate first.

- **Read state.** Run `pnpm -s hg timer state`. The JSON has `running`, `description` and `elapsed` (`H:MM:SS`), plus `url` and `workspace`. This is read-only.
- **Start (`timer-start`).** Run `pnpm -s hg timer start --description "Verify run $R" --then screenshot --path $D/timer-start-running.png`. The JSON has `running: true` and the description.
- **Start by keyboard (`timer-start`).** Run `pnpm -s hg fill --label "Description" --value "Client call" --submit`. `--submit` presses Enter, which starts the timer. `timer state` in the next call reports `running: true`.
- **Reload (`timer-reload`).** Wait 3 s or more, then run a fresh `pnpm -s hg timer state`. A fresh call is a hard reload. It still reports `running: true`, with `elapsed` of 3 s or more and the same description.
- **Stop (`timer-stop`).** Run `pnpm -s hg timer stop --then screenshot --path $D/timer-stop-after.png`. The JSON has `running: false` and `elapsed` `0:00:00`. A fresh `timer state` agrees. The `Saved H:MM:SS.` toast exists only in that call's page.
- **Billable (`timer-billable`).** Run `pnpm -s hg click --role button --name "Billable" --then snapshot --aria`. The `Billable` button's `[pressed]` state flips. While running, a fresh call keeps it.
- **Edit the description (`timer-edit-description`).** While running, run `pnpm -s hg fill --label "Description" --value "Verify edited $R" --submit`. Enter saves it. A fresh `timer state` reports the new description.
- **Refused start (`timer-refused`).** Run `pnpm -s hg timer start --description "$(printf 'x%.0s' $(seq 3001))"`. The bar is optimistic, so the step can report `running: true` before the server refuses. A fresh `timer state` must report `running: false`. The `Description can be at most 3000 characters.` toast exists only in the first call.
- **Not drivable with `hg` at `cffdc88`:**
  - `timer-start-edit`: the elapsed button's name, `Elapsed H:MM:SS. Edit start time`, changes every second, and `click` needs an exact name.
  - `timer-tabs`: live sync between two open tabs needs two pages at once, and each `hg` call is a single page.
  - `timer-single` across workspaces: it needs the workspace switcher (`auth.md`).

  Report these as not driven.

## Gotchas

- `fill --label "Description"` **without** `--submit` still writes while a timer runs. The bar autosaves the description 800 ms after typing stops, and on blur. The guard treats that `fill` as read-only, so don't type into a running timer in a customer workspace.
- A stop less than a second after the start saves nothing: the toast reads `Under a second: nothing was saved.` Don't count it as a lost entry.
- `timer start` waits only for the `Stop` button, and the bar shows `Stop` before the server confirms. Treat a fresh `timer state` as the truth.
- `timer start` fails with `timer already running`, and `timer stop` with `no timer running`. Read `timer state` first.
- A timer running in one workspace is stopped when you start one in another. The single-timer rule is per user, not per workspace.
- There's no entry list yet (CLK-8). Proof that a stop persisted is a fresh `timer state` reporting `running: false`, not a row in a list.
- The `Start time` field is `datetime-local` in the profile's time zone, not the machine's.
- Project and tag pickers on the bar come with CLK-14, and manual mode with CLK-10. They aren't on these builds. Report them as not built.
- In customer workspaces on :3200, `timer start` and `timer stop` fail with `customer workspace`, and so does `click --role button --name "Billable"`. `timer state` is allowed.
