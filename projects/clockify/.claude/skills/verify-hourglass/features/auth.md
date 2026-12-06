# Authentication

A visitor signs up with email and password, which creates a workspace they own. Users log in and out, and signed-out visits to app pages bounce to the login page and return afterwards. Signed-in users edit their profile (name, time zone) and switch between the workspaces they belong to.

## Sub-features

- `auth-signup` creates an account and a workspace owned by the new user, then lands on `/tracker`. **Mutating.**
- `auth-login` logs in with email and password and returns to the page in `?next=`. Read-only.
- `auth-login-error` shows the same error for a wrong password and an unknown email. Read-only.
- `auth-logout` ends the session from the Account menu and lands on `/login`. Read-only.
- `auth-gate` sends signed-out visits to `/login?next=<path>`. `/login`, `/signup`, `/invite/<token>` and `/api/health` stay public. Read-only.
- `auth-profile` saves the name and time zone at `/profile`. **Mutating.**
- `auth-switch` switches the active workspace from the top bar. Read-only, because it changes only the session.

## How to get to it (user POV)

- Open `/` or any app page while signed out. The app redirects to `/login`.
- On `/login`, the `Create an account` link goes to `/signup`. On `/signup`, the `Log in` link goes back.
- Signed in: the avatar button `Account menu` at the top right holds `Profile` and `Log out`.
- Signed in with two or more workspaces: the workspace name in the top bar opens a `Switch workspace` menu.

## Driving it with hg

Preconditions:

- `pnpm -s hg doctor` is `ok`.
- For `auth-signup`, the target is a preview, :3100, or :3200 with a sandbox address.
- For `auth-login` with a persona, `PERSONA_PASSWORD` is `set` and the persona exists on the target (`docs/personas.md`). Previews have no personas.

- **Sign up (`auth-signup`).** On `/signup` (heading `Create your account`), fill the form and submit. Run `pnpm -s hg fill --label "Your name" --value "Verify Owner"`, `pnpm -s hg fill --label "Email" --value "verify+<run>@sandbox.hourglass.test"`, `pnpm -s hg fill --label "Password" --value "<throwaway password, 8–128 chars>"`, `pnpm -s hg fill --label "Workspace name" --value "Verify <run>"`, then `pnpm -s hg click --role button --name "Create account"`. The URL ends in `/tracker`, and the top bar shows `Verify <run>`.
- **Log in as a persona (`auth-login`).** Run `pnpm -s hg login owner@brightline.test`. The JSON reports success, and `pnpm -s hg snapshot --aria` shows the top bar with `Brightline Studio`.
- **Return to the page you asked for (`auth-gate`, `auth-login`).** While signed out, open `/team`. The URL becomes `/login?next=%2Fteam`. Log in with `Email`, `Password` and `pnpm -s hg click --role button --name "Log in"`. The URL ends in `/team`.
- **Login error (`auth-login-error`).** On `/login`, fill `Email` with a real address and `Password` with a wrong one, then click `Log in`. The form shows `Invalid email or password.` Repeat with an unknown email. The text is identical.
- **Log out (`auth-logout`).** Open the avatar menu, labeled `Account menu` (see Gotchas: it isn't a button), then run `pnpm -s hg click --role menuitem --name "Log out"`. The URL ends in `/login`, and the heading is `Log in`.
- **Profile (`auth-profile`).** Open the `Account menu`, then run `pnpm -s hg click --role menuitem --name "Profile"`. Fill `Name` with `pnpm -s hg fill --label "Name" --value "Verify Renamed"`, then click `Save changes`. A status reads `Profile saved.`, and after a reload `Name` still holds `Verify Renamed`.
- **Switch workspace (`auth-switch`).** With two memberships, click the workspace name in the top bar (accessible name ends in `Switch workspace`), then run `pnpm -s hg click --role menuitem --name "<other workspace>"`. The top bar shows the other workspace's name.
- **Proof.** After each step, run `pnpm -s hg snapshot --aria > docs/pr-shots/verify/auth/<id>-<step>.aria.json` and `pnpm -s hg screenshot docs/pr-shots/verify/auth/<id>-<step>.png`.

## Gotchas

- Previews start with an empty database, so persona logins fail there. Sign up instead. `hg login` reads `PERSONA_PASSWORD`, so it can't log in as an account you signed up with a throwaway password. The session from the sign-up persists in the `hg` profile anyway.
- Before the customer seed (CLK-18) is deployed, the persona logins don't exist on :3200 either. Sign up `<persona>+s1@sandbox.hourglass.test` (`docs/client-test-plans.md`).
- Never put `PERSONA_PASSWORD`'s value on a command line. `hg fill --value` arguments are visible in the process list and in your transcript. Use `hg login` for personas and a throwaway password for sign-ups.
- Login is rate-limited in process memory: 10 attempts per IP and email, and 30 per email, in a 15-minute window. Past that the form shows `Too many login attempts. Try again in N minutes.` Don't loop wrong passwords against a persona you still need. Sign-ups are limited to 20 per IP per hour. A server restart clears both limits.
- A duplicate sign-up email shows `We couldn't create an account with those details. If you already have one, log in instead.` That is deliberate: the app doesn't reveal which emails exist.
- `Account menu` is a `<details>` disclosure. In the accessibility tree it is a `group` named by the avatar's initials (for example `group: VO`), not a button, so `click --role button --name "Account menu"` matches nothing. Playwright's `getByLabel("Account menu")` works (checked on 2026-12-05). Until `hg` can click by label, `auth-logout` and `auth-profile` are not drivable with `hg`. The workspace switcher is built the same way, with the hidden text `Switch workspace`.
- Visiting `/login` while signed in redirects straight to `?next=` or `/tracker`. Log out first to see the form.
- The `Time zone` field on `/profile` is a native `<select>`. The first `hg` has no select command, so report a time-zone change as not driven.
- A user removed from their only workspace lands on `/welcome` (`Create a workspace`) instead of `/tracker`.
