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

- The build has the timer bar. `/tracker` has the `Timer` region, not "Coming in a later ticket".
- Signed in on a preview, on :3100, or in a sandbox workspace. No timer is running (`pnpm -s hg timer state` reports none).

- **Read state.** Run `pnpm -s hg timer state`. The JSON reports idle or running, with the description and elapsed time.
- **Start (`timer-start`).** Run `pnpm -s hg timer start --description "Verify run <run>"`. Then `timer state` reports running, the `Stop` button is visible, and the tab title matches `▶ 0:00:0N · Verify run <run>`.
- **Start by keyboard (`timer-start`).** Run `pnpm -s hg fill --label "Description" --value "Client call"`, then press Enter. The first `hg` has no key command, so `timer start` stands in for this path. Report the Enter path as not driven.
- **Reload (`timer-reload`).** Wait at least 3 s, then leave the page and come back: `pnpm -s hg click --role link --name "Tags"`, then `pnpm -s hg click --role link --name "Time tracker"`. `timer state` is still running with elapsed ≥ 3 s, and `Description` still holds the text.
- **Stop (`timer-stop`).** Run `pnpm -s hg timer stop`. The bar shows `Start` and `0:00:00`, and a status toast reads `Saved H:MM:SS.` The tab title returns to `Time tracker · Hourglass`.
- **Billable (`timer-billable`).** Run `pnpm -s hg click --role button --name "Billable"`. The toggle's `pressed` state flips in `snapshot --aria`. While running, a reload keeps it.
- **Move the start (`timer-start-edit`).** While running, run `pnpm -s hg click --role button --name "Elapsed"` (the name starts with `Elapsed`), then `pnpm -s hg fill --label "Start time" --value "<yyyy-MM-ddTHH:mm:ss one hour ago, in the profile's time zone>"` and click `Save`. The elapsed time is ≥ 1:00:00 and survives a reload. With a time in the future, the form shows `The start time can't be in the future.`
- **One running timer (`timer-single`).** Start a timer in workspace A, switch to workspace B (`auth.md` → `auth-switch`), and start one there. Switch back to A: `timer state` is idle, because the first timer got an end time. In a single tab, the bar shows `Stop` while running, so a second start in the same workspace isn't possible from the UI.
- **Refused start (`timer-refused`).** Fill `Description` with 3001 characters and start. An alert toast reads `Description can be at most 3000 characters.`, the bar is back to idle, and the draft text is kept.
- **Proof.** Capture idle, running, after reload and stopped: `pnpm -s hg screenshot docs/pr-shots/verify/timer/<id>-<step>.png`, with `pnpm -s hg timer state > docs/pr-shots/verify/timer/<id>-<step>.json` next to each.

## Gotchas

- A stop less than a second after the start saves nothing: the toast reads `Under a second: nothing was saved.` Don't count it as a lost entry.
- The bar is optimistic. It flips to running before the server confirms, and the region is `aria-busy` until then. Assert after `aria-busy` is false, or use `timer state`.
- A timer running in one workspace is stopped when you start one in another. The single-timer rule is per user, not per workspace.
- Another tab catches up on focus or within a 5-second poll. Allow up to 10 s before calling tabs out of step.
- `hg` has no reload command. Moving to another page and back remounts the bar from the server, which is close to a reload but not a hard one. A hard reload or a second tab needs plain Playwright. Say which one you used in `RUN.md`.
- There's no entry list yet (CLK-8). Proof that a stop persisted is the `Saved …` toast plus `timer state` reporting idle after a reload, not a row in a list.
- The `Start time` field is `datetime-local` in the profile's time zone, not the machine's. Read the current value from `snapshot --aria` and shift it.
- A Stop in tab B while tab A is still saving a description shows `This timer was already stopped, maybe in another tab.` in tab A. That's expected.
- Project and tag pickers on the bar come with CLK-14, and manual mode with CLK-10. They aren't on this build. Report them as not built.
- Every step that starts, stops or edits is mutating. In customer workspaces on :3200, `hg timer start|stop` refuses with `customer workspace`. Use `timer state` there.
