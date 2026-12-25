# Authentication

A visitor signs up with email and password, which creates a workspace they own. Users log in and out, and signed-out visits to app pages bounce to the login page and return afterwards. Signed-in users edit their profile (name, time zone), change their password, log out their other devices and switch between the workspaces they belong to.

## Sub-features

- `auth-signup` creates an account and a workspace owned by the new user, then lands on `/tracker`. **Mutating.**
- `auth-login` logs in with email and password and returns to the page in `?next=`. Read-only.
- `auth-login-error` shows the same error for a wrong password and an unknown email. Read-only.
- `auth-logout` ends the session from the Account menu and lands on `/login`. Read-only.
- `auth-gate` sends signed-out visits to `/login?next=<path>`. `/`, `/login`, `/signup`, `/invite/<token>` and `/api/health` stay public. Read-only.
- `auth-profile` saves the name and time zone at `/profile`. **Mutating.**
- `auth-password` changes the password at `/profile` (current password required, rate limited with logins) and ends every other session. **Mutating.** Needs a throwaway user: it signs the other devices out.
- `auth-other-devices` ends every session but this one with `Log out other devices` at `/profile`. **Mutating.**
- `auth-switch` switches the active workspace from the top bar. Read-only, because it changes only the session.

## How to get to it (user POV)

- Open `/` while signed out: the public landing page, with `Log in` and `Sign up` in its header (signed in, `/` opens `/tracker`). Open any app page while signed out: the app redirects to `/login`.
- On `/login`, the `Create an account` link goes to `/signup`. On `/signup`, the `Log in` link goes back.
- Signed in: the avatar button `Account menu` at the top right holds `Profile` and `Log out`.
- Signed in with two or more workspaces: the workspace name in the top bar opens a `Switch workspace` menu.

## Driving it with hg

Preconditions:

- `pnpm -s hg doctor` is `ok`, and `HG_URL` is set (SKILL.md → Launch).
- `HG_RUN` is set to your agent name (SKILL.md → Launch). Recipes marked **writes** or **login** exit 2 without it.
- For `auth-signup`, the target is a preview or :3100. On :3200, `hg` refuses the `Create account` click.
- For persona logins, `personaPassword.set` is `true` and the persona exists on the target (`docs/personas.md`). Previews have no personas.
- `R=$(date +%s)`, `PW=$(openssl rand -base64 12 | tr -d '/+=')` (throwaway) and `A=docs/pr-shots/verify/auth`.

Every command below ran on a preview of CLK-34 `7c21884` merged with CLK-11, with outputs in `docs/pr-shots/verify/auth/RUN-hg.md`. The sign-up, the run-name refusal and the :3200 refusal were rerun with `257c5e2`, with outputs in `RUN-hg-257c5e2.md`.

- **Sign up (`auth-signup`, writes).** Run `pnpm -s hg goto /signup --then fill --label "Your name" --value "Verify Owner" --then fill --label "Email" --value "verify+$R@sandbox.hourglass.test" --then fill --label "Password" --value "$PW" --then fill --label "Workspace name" --value "Verify $R" --then click --role button --name "Create account" --then screenshot --path $A/auth-signup-after.png`. The `Create account` step can still report `/signup`, because the redirect lands after the step. A following `pnpm -s hg snapshot --aria` reports a `url` ending in `/tracker` and `workspace` `Verify <R>`.
- **Log out (`auth-logout`).** Run `pnpm -s hg click --label "Account menu" --then click --role menuitem --name "Log out" --then snapshot --aria --path $A/auth-logout-after.aria.yml`. The `url` ends in `/login`, and `workspace` is `null`. *Not on :3200: the logout POST is blocked there, so the session stays logged in. End a :3200 session by deleting your run's session files (`../SKILL.md` → Cleanup).*
- **Signed-out redirect (`auth-gate`).** While signed out, run `pnpm -s hg goto /team --then snapshot --aria --path $A/auth-gate.aria.yml`. The `url` ends in `/login?next=%2Fteam`, with heading `Log in`.
- **Login error (`auth-login-error`, login, writes).** Run `pnpm -s hg goto /login --then fill --label "Email" --value "verify+$R@sandbox.hourglass.test" --then fill --label "Password" --value "wrong-password-1" --then click --role button --name "Log in" --then snapshot --aria --path $A/auth-login-error.aria.yml`. The snapshot has `Invalid email or password.` An unknown email gets the identical text. With `PERSONA_PASSWORD` set, `pnpm -s hg login --email "nobody+$R@sandbox.hourglass.test"` fails with `login failed: Invalid email or password.`
- **Log in and return to the page you asked for (`auth-login`, `auth-gate`, writes).** Run `pnpm -s hg goto /team --then fill --label "Email" --value "verify+$R@sandbox.hourglass.test" --then fill --label "Password" --value "$PW" --then click --role button --name "Log in" --then screenshot --path $A/auth-login-returns-to-next.png`. The last `url` ends in `/team`.
- **Log in as a persona (`auth-login`, login).** Run `pnpm -s hg login agency-owner`, or `pnpm -s hg login owner@brightline.test`. The JSON has `ok: true`, `email`, `workspace: "Brightline Studio"` and `customerWorkspace: true`.
- **Profile (`auth-profile`, writes).** Run `pnpm -s hg click --label "Account menu" --then click --role menuitem --name "Profile" --then fill --label "Name" --value "Verify Owner R" --then select --label "Time zone" --option "America/Chicago" --then click --role button --name "Save changes" --then snapshot --aria --path $A/auth-profile-saved.aria.yml`. The snapshot has the status `Profile saved.` Then run `pnpm -s hg reload --then snapshot --aria --path $A/auth-profile-reloaded.aria.yml`. It shows `textbox "Name": Verify Owner R` and `option "America/Chicago" [selected]`.
- **Switch workspace (`auth-switch`, writes).** With two memberships, open the switcher with `pnpm -s hg click --text "Switch workspace"`, then add `--then click --role menuitem --name "<other workspace>"`. The JSON's `workspace` becomes the other workspace. *This step hasn't been run. Confirm the opener and record it here.*

## Gotchas

- Previews start with an empty database, so persona logins fail there. Sign up instead. `hg login` always uses `PERSONA_PASSWORD`, so log back in to a sign-up account through the form.
- Before the customer seed (CLK-18) is deployed, the persona logins don't exist on :3200 either. `hg` can't sign up there, because :3200 is read-only for it, so run sign-up journeys on a preview or :3100.
- Never put `PERSONA_PASSWORD`'s value in an argument. pnpm echoes every argument to stderr, and it lands in your transcript. Use `hg login` for personas and a throwaway password for sign-ups.
- `hg login` clears the session's cookies first, so it signs out whoever that session held. Like every write, it needs `HG_RUN`. Without it, it exits 2 with `login and writes need a session of your own: set HG_RUN (or --run) to your agent name`.
- Logging out through the menu needs no run name. `Account menu` and `Log out` are shell controls, so the guard treats both clicks as read-only. On :3200 the click runs, but `hg` blocks the logout's POST and lists it under `blocked`, so nothing logs out.
- `Account menu` is a `<details>` disclosure. In the accessibility tree it is a `group` named by the avatar's initials (`group: VO`), not a button, so `click --role button --name "Account menu"` fails. Use `click --label "Account menu"`. The menu's `Profile` and `Log out` are `menuitem`s. The missing button role is also an accessibility gap in the app: file it as a complaint.
- The first 5 failed attempts on an email are free. After the 6th, each further attempt waits 1, 2, 4, 8, 16, then 30 s (`Too many failed attempts. Try again in N seconds.`).
- Per account, 100 attempts per 24 h, then one per 15 minutes (`Too many failed attempts. Try again in N minutes.`).
- A successful login writes nothing to the limiter, in memory or in Postgres. It doesn't clear failures made before it: delay failures expire 15 minutes after the last one, and daily-ceiling failures stay for their 24 h window.
- 7 or more logins of one email at the same moment (parallel test workers on one persona) get `Try again in 1 second.` for the extra ones. Give each worker its own account.
- While an owner's own attempt is in flight, a stranger can see a block the owner caused: the lane's next delay step when the lane's committed failures plus all attempts in flight on it reach 6, or the ceiling's 15-minute block when the account's counted attempts plus all attempts in flight on it reach 100. A prober that catches the owner's in-flight attempt can then learn whether that attempt succeeded, which shows the account exists and its owner just logged in: on the ceiling by probing again before the 15-minute block it was shown ends, and on the lane from the delays its next failures get, for as long as the lane lives (15 minutes after its last failure) and its delay is under 30 s, because a failure adds a step and a success doesn't. Catching it needs a probe inside that attempt (about 0.1 s, about 1 s with the hash pool loaded). Removing it needs per-requester state, a trusted IP (CLK-114). With a trusted IP the lane half goes away, but the ceiling half (the account reaching 100 while the owner's attempt is in flight) stays, because the ceiling is per account.
- While the daily ceiling is active, the message alternates between "N seconds" (the delay) and "15 minutes" (the ceiling).
- Beyond 32 logins at once in one process, the rest get `Try again in 1 second.`
- The daily count is in Postgres (`login_attempts`) and survives restarts and deploys. The delay is in memory and a restart clears it.
- A stranger who keeps polling an email locks its owner out while the polling lasts.
- Don't loop wrong passwords against a persona you still need. Use a fresh sign-up instead, or on development only, delete that row.
- Sign-ups: 5 per address, 20 per company domain (not for gmail.com and other shared providers, nor for an address with a still-valid invite to it), 250 overall per 15 minutes (`Too many sign-up attempts. Try again in N minutes.`, or `N seconds` under two minutes), in memory, no IP. The e2e and preview servers run the higher `e2e` profile.
- A duplicate sign-up email shows `We couldn't create an account with those details. If you already have one, log in instead.` That is deliberate: the app doesn't reveal which emails exist.
- Visiting `/login` while signed in redirects straight to `?next=` or `/tracker`. Log out first.
- A user removed from their only workspace lands on `/welcome` (`Create a workspace`) instead of `/tracker`.
- On :3200, `Save changes` on the profile is a mutating click and is refused with `production (:3200) is read-only for hg`. In a customer-named workspace on a preview or :3100, it fails with `customer workspace`. The profile belongs to the persona, not the customer's data, but the guard can't tell the difference.
