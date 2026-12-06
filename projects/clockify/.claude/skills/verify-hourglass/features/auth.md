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

- `pnpm -s hg doctor` is `ok`, and `HG_URL` is set (SKILL.md → Launch).
- For `auth-signup`, the target is a preview, :3100, or :3200 with a sandbox address.
- For persona logins, `personaPassword.set` is `true` and the persona exists on the target (`docs/personas.md`). Previews have no personas.

- **Sign up (`auth-signup`).** Starting signed out (a new `HG_RUN` opens on `/login`), make the throwaway values `R=$(date +%s)` and `PW=$(openssl rand -base64 12 | tr -d '/+=')`. Then run `pnpm -s hg click --role link --name "Create an account" --then fill --label "Your name" --value "Verify Owner" --then fill --label "Email" --value "verify+$R@sandbox.hourglass.test" --then fill --label "Password" --value "$PW" --then fill --label "Workspace name" --value "Verify $R" --then click --role button --name "Create account" --then click --role link --name "Time tracker"`. The last step's JSON has `url` ending in `/tracker` and `workspace` set to `Verify <R>`. Checked on a preview of `cffdc88`.
- **Log in as a persona (`auth-login`).** Run `pnpm -s hg login agency-owner`, or `pnpm -s hg login owner@brightline.test`. The JSON has `ok: true`, `email`, `workspace: "Brightline Studio"` and `customerWorkspace: true`.
- **Log in through the form (`auth-login`).** Use this for a sign-up account, whose password isn't `PERSONA_PASSWORD`. From `/login`, run `pnpm -s hg fill --label "Email" --value "verify+$R@sandbox.hourglass.test" --then fill --label "Password" --value "$PW" --then click --role button --name "Log in" --then click --role link --name "Time tracker"`. The last step lands on `/tracker` in `Verify <R>`.
- **Signed-out redirect (`auth-gate`).** Run `HG_RUN=anon-$R pnpm -s hg snapshot --aria`. A run with no session opens the target root, and the JSON's `url` ends in `/login`, with heading `Log in` in `aria`.
- **Login error (`auth-login-error`).** With `PERSONA_PASSWORD` set, run `HG_RUN=anon-$R pnpm -s hg login --email "nobody+$R@sandbox.hourglass.test"`. Then run the same command with the sign-up account's email, whose password differs from `PERSONA_PASSWORD`. Both fail with the same error: `login failed: Invalid email or password.`
- **Proof.** Add `--then screenshot --path docs/pr-shots/verify/auth/<id>-<step>.png --then snapshot --aria --path docs/pr-shots/verify/auth/<id>-<step>.aria.yml` to the step's chain.
- **Not drivable with `hg` at `cffdc88`:**
  - `auth-logout` and `auth-profile`: they need the `Account menu`, which `click` can't reach (see Gotchas).
  - `auth-switch`: it needs the workspace switcher, which is built the same way.
  - `auth-gate` returning to `?next=` after login: there's no `goto`.
  - Changing the profile's `Time zone`: it's a `<select>`.

  Report these as not driven. Use a new `HG_RUN` to start signed out instead of logging out.

## Gotchas

- Previews start with an empty database, so persona logins fail there. Sign up instead. `hg login` always uses `PERSONA_PASSWORD`, so log back in to a sign-up account through the form.
- Before the customer seed (CLK-18) is deployed, the persona logins don't exist on :3200 either. Sign up `<persona>+s1@sandbox.hourglass.test` (`docs/client-test-plans.md`).
- Never put `PERSONA_PASSWORD`'s value in an argument. pnpm echoes every argument to stderr, and it lands in your transcript. Use `hg login` for personas and a throwaway password for sign-ups.
- Without the trailing `click --role link --name "Time tracker"`, the sign-up call can end before the session cookie arrives. The next call is then still signed out, on `/signup` (seen on `cffdc88`).
- `hg login` clears the run's cookies first, so it signs out whoever that run held.
- Login is rate-limited in process memory: 10 attempts per IP and email, and 30 per email, in a 15-minute window. Past that the form shows `Too many login attempts. Try again in N minutes.` Don't loop wrong passwords against a persona you still need. Sign-ups are limited to 20 per IP per hour. A server restart clears both limits.
- A duplicate sign-up email shows `We couldn't create an account with those details. If you already have one, log in instead.` That is deliberate: the app doesn't reveal which emails exist.
- `Account menu` is a `<details>` disclosure. In the accessibility tree it is a `group` named by the avatar's initials (`group: VO`), not a button. `pnpm -s hg click --role button --name "Account menu"` and `--role group` both fail with `no visible … named "Account menu"` (checked on `cffdc88`). Playwright's `getByLabel("Account menu")` works. This is also an accessibility gap in the app: file it as a complaint, not a reason to skip.
- Visiting `/login` while signed in redirects straight to `?next=` or `/tracker`.
- A user removed from their only workspace lands on `/welcome` (`Create a workspace`) instead of `/tracker`.
