# Screen spec: log in, sign up, invite, welcome and profile

Group 3 of `direction.md` section 10. Ticket CLK-65 ([CLOCK-68](https://ronaldris.atlassian.net/browse/CLOCK-68)). Builds on CLK-63 (tokens, primitives, `PageContainer`), CLK-116 (`Button pending`) and CLK-151 (the raced-login check in `src/app/(auth)/actions.ts`); start after CLK-151 merges. Independent of CLK-64. Inherits [`tracker.md`](tracker.md). Where this file and `direction.md` disagree, this file wins for layout, and the tokens stay in the direction.

This file replaces `auth-and-profile.md` (PR #124). That spec kept the centered card and only restyled it. The owner's verdict on dev, where the new tokens are already live, is that the app "looks the same". A centered logo above a centered card is the starter-kit login, so new tokens inside it don't read as a redesign. This version changes the composition. It also covers the Password and Sessions sections that CLK-89 added to `/profile` after #124 was written.

**Before** (dev tip `8116659`, `app-dev` on :3000, 2026-12-09): [`before/dev-1209/`](before/dev-1209/), named `<screen>-<state>-<theme>-<width>.png`: `login-{light,dark}-{1440,375}`, `login-light-768`, `signup-{light,dark}-1440`, `signup-light-375`, `invite-invalid-{light,dark}-1440`, `invite-invalid-light-375`, `profile-light-1440`. `pnpm hg` masks inputs in magenta, so the profile shot hides the field values. Older states (error, focus, invite signed out, profile saved, dark profile) are in [`before/dev/`](before/dev/). **After**: `docs/pr-shots/CLK-65/<screen>-<state>-<theme>-<width>.png`.

## 1. What is wrong today (seen on dev)

1. **It looks like the starter template.** Logo, then a 384px card floating in the middle of an empty page. Nothing on the page says what the product does.
2. **Dark mode inverts elevation.** The page is `bg-muted/40` and the card `bg-background`, so the card is darker than the page (`login-dark-1440.png`). In light mode the card is not white either.
3. **One layout, three copies.** `(auth)/layout.tsx`, `invite/[token]/page.tsx` and `welcome/page.tsx` each repeat the logo-plus-card markup.
4. **A failed submit wipes the email.** React resets an uncontrolled form after its action runs. The direction (section 8) says to keep the user's input.
5. **Sizes.** Titles are 20px; the direction's page title is 24/32. Inputs use 14px text, and iOS Safari zooms the page when a field under 16px gets focus. Links inside sentences differ from the text only by colour (WCAG 1.4.1). The invite's outline link has no border, because `buttonVariants()` is called without `cn()`.
6. **Profile.** It is `max-w-3xl` and centered, so its title sits 190px right of every other page's title. Its three cards (`bg-background`, so not white) look identical, and the section headings are 18px. "Profile saved." is a full-width tinted block that pushes the form down when it appears. The disabled email is just faded, with no reason given.
7. **Dead ends.** "Invite not available" offers no way forward. Welcome doesn't say which account is signed in.

## 2. Auth frame: a split screen (`AuthShell`)

Put one component in `src/components/layout/auth-shell.tsx`. `(auth)/layout.tsx`, `invite/[token]/page.tsx` and `welcome/page.tsx` all render it, and their copies of the markup go.

```
>= 1024 (lg)                                                  < 1024
+---------------------------+--------------------------------+  +----------------------+
| [logo]                    |                                |  | [logo]               |
|                           |   See where your week goes.    |  |                      |
|   Log in                  |   Start a timer when you ...   |  |  Log in              |
|   Welcome back.           |  +--------------------------+  |  |  Welcome back.       |
|   [error]                 |  | Homepage copy  1:12:40 [■]| |  |  [error]             |
|   Email  [__________]     |  +--------------------------+  |  |  Email  [_________]  |
|   Password [________]     |  | Today          Total 3:15 |  |  |  Password [______]   |
|   [      Log in      ]    |  | Wireframes ...    1:45:00 |  |  |  [    Log in     ]   |
|   New to Hourglass? ...   |  | Sprint planning   0:50:00 |  |  |  New to Hourglass?   |
|                           |  +--------------------------+  |  |                      |
+---------------------------+--------------------------------+  +----------------------+
  form pane: bg-card            showcase: bg-sidebar, aria-hidden   form pane only
```

| Part | Spec |
|---|---|
| Root | `min-h-dvh bg-card`, and `lg:grid lg:grid-cols-[minmax(26rem,2fr)_3fr]` (at 1440 the form pane is 576px and the showcase 864px; at 1024 they are 416px and 608px). Auth pages have no sidebar, so a viewport breakpoint is correct here (tracker.md section 1 allows them for viewport-level chrome). |
| Form pane | `flex min-h-dvh flex-col px-4 md:px-6 lg:px-8`. A 56px header row (`h-14 flex items-center`) holds the `Logo`, left aligned, in a row the same height as the app's top bar, so the logo barely moves after login. Under it, `<main>` (`flex flex-1 flex-col items-center pt-8 pb-12 lg:justify-center lg:pt-0`) holds the content column, `w-full max-w-sm`. From `lg` the form is centered vertically. Below `lg` it is top-aligned, so the phone keyboard doesn't hide the fields. |
| No card | The form sits directly on the pane. There is no box inside a box: the pane is the elevated surface. In light it is white against the tinted showcase; in dark it is `card` (0.20), lighter than the showcase (0.18). This fixes the inverted elevation by construction. |
| Showcase | Only from `lg`: `hidden lg:flex sticky top-0 h-dvh items-center justify-center border-l border-sidebar-border bg-sidebar px-12`, with `aria-hidden="true"` and nothing focusable inside. Content: section 2.1. |
| Title block | `h1` `text-2xl font-semibold tracking-tight` (24/32), then one sentence in `text-sm text-muted-foreground leading-6`, 4px below it. 24px from the title block to the first field (or to the error). |
| Fields | `Label` over `Input`, 6px apart. 16px between fields. Inputs are `h-10 text-base md:text-sm`: 40px, matching the `lg` button, and 16px text on phones so iOS doesn't zoom. Pass these classes on the auth forms; don't change the `Input` primitive in this ticket. Helper text under a field is `text-xs text-muted-foreground`, linked with `aria-describedby`. |
| Submit | `Button size="lg"`, `w-full`, 24px below the last field. |
| Footer link | 24px below the button, `text-sm text-muted-foreground`, centered. The link is `font-medium text-primary underline underline-offset-4 decoration-primary/40 hover:decoration-primary` (underlined at all times, so it doesn't rely on colour alone). |

### 2.1 Showcase (`src/components/layout/auth-showcase.tsx`, server component, static)

It shows what the product does, built from the same tokens as the tracker. It is not an illustration and not a screenshot. Content is a constant in the file: no clock, no data fetch, no customer names. That keeps it identical in the visual baseline.

- `max-w-md w-full flex flex-col gap-6`.
- Headline `text-2xl font-semibold tracking-tight text-foreground`: **"See where your week goes."** Under it one `text-sm leading-6 text-muted-foreground` sentence: **"Start a timer when you begin, stop it when you're done, and Hourglass adds it up by client and project."**
- A timer-bar replica: `rounded-lg border bg-card shadow-xs`, 64px high, `px-4`. Left: "Homepage copy review" (14/500) over a 12px muted line made of a 8px project dot (`#0d9488`, teal) and "Website redesign". Right: "1:12:40" (`text-xl font-semibold tabular-nums`) and a 32px-high pill styled like the primary button that reads "Stop", with the static 8px `bg-primary-foreground` dot. It is a `span`, not a `button`.
- A day card replica, 12px below it: `rounded-lg border bg-card shadow-xs`. A 40px header on `muted/50` shows "Today" and "Total 3:15:00". Three 44px rows in a `divide-y` list, each with a project dot, a description (truncate) and a right-aligned `tabular-nums` duration (600):
  - "Wireframes for pricing page", blue `#2563eb`, 1:45:00
  - "Sprint planning", purple `#9333ea`, 0:50:00
  - "November invoices", slate `#475569`, 0:40:00
- Every dot stands next to a project or entry name, so colour never carries the meaning alone.

## 3. Log in and sign up

### 3.1 Log in (`/login`)

Title "Log in", sentence "Welcome back." Then `FormError` (when set), Email, Password, the "Log in" button, and the footer "New to Hourglass? Create an account" (keeps `next` in the link, as today).
- Email: `type=email`, `autoComplete=email`, `required`. Password: `autoComplete=current-password`, `required`. No autofocus (on a phone it raises the keyboard before the page is read).
- No show-password toggle in this ticket: its accessible name would match `getByLabel("Password")`. See the follow-ups.

### 3.2 Sign up (`/signup`, `/signup?invite=`)

Title "Create your account", sentence "Set up your account and your first workspace." With an invite, the title is "Join {workspace}" and the sentence is "Create an account to join this workspace."
Fields: Your name; Email; Password (hint "At least 8 characters.", `id="password-hint"`); Workspace name (not shown with an invite; placeholder "e.g. Acme Studio"). Button "Create account". Footer "Already have an account? Log in" (with an invite it keeps `?next=/invite/{token}`).
- **Invited email**: `readOnly`, styled `bg-muted text-foreground` (15.51 light, 14.21 dark), with the hint "Your invite was sent to this address." under it. It stays focusable and is still submitted.
- `name`, `id` and `autoComplete` values stay as they are today (`name`, `email`, `new-password`).

### 3.3 States (both forms, and the invite and welcome forms where they apply)

| State | Look and behavior |
|---|---|
| Empty | As above. |
| Pending | `Button pending` (CLK-116): a spinner over the hidden label, so the width and the accessible name ("Log in", "Create account") don't change, with `aria-busy`. The form gets `aria-busy`. Inputs stay enabled. This replaces the "Logging in…" and "Creating account…" labels, which no spec selects. |
| Wrong credentials | `FormError` (icon plus text, `role=alert`, `data-testid=form-error`, `destructive` on `card`: 5.89 light, 6.75 dark) between the title block and the first field. Text: "Invalid email or password." **Email kept, password cleared** (row "Input kept"). No field is marked `aria-invalid`, because the message doesn't say which field is wrong. Focus stays where it was, and `role=alert` announces the message. |
| **Raced login** (CLK-151) | **Pixel- and DOM-identical to "Wrong credentials".** Same `FormState` object, same text, same field values (email kept, password cleared), same focus, no redirect, no flash of the tracker, no extra message. How to guarantee it: section 3.4. |
| Rate limited | Same `FormError` component, same position, same icon. The server's text carries the wait ("Too many failed attempts. Try again in 15 minutes." / "… in 42 seconds."; sign-up: "Too many sign-up attempts. …"). Email kept, password cleared. The button stays enabled: there is no countdown and no disabled state, because the server stays the only judge (a client timer would drift and adds behavior). |
| Sign-up refused | `FormError` with the server's text. Name, email and workspace name kept; password cleared. |
| Browser validation | Native `required`, `type=email` and `minLength` bubbles stay as they are. |
| Input kept | The action returns its error together with the submitted non-secret values, `{ error, fields: { email, name?, workspace? } }`, and each input uses `defaultValue={state?.fields?.x}`. **The password is never returned.** This works without JavaScript too (progressive enhancement). It edits `src/app/(auth)/actions.ts`, which is in this ticket's `touches`; no data is stored. |
| Focus | Solid 2px `--ring` with a 2px offset (`ring` on `card`: 4.28 light, 8.17 dark). Tab order: fields, button, footer link. The showcase has no tab stops. |
| Loading | None. These pages render on the server in well under 200ms, so there's no skeleton. |

### 3.4 Raced login: what the builder must keep identical

CLK-151 makes `credentialsAccepted` return `false` when the password changed during the login. `logIn` then returns the same `BAD_LOGIN` as for a wrong password. For the UI to stay identical:
1. Build the returned state in **one place**: the single `return` at the end of `logIn`, as `{ error, fields: { email } }`. Don't attach `fields` inside `credentialsAccepted` or on any path only one case takes. CLK-151's L1 test compares the raced result with a wrong-password result using `toEqual`, so it then covers `fields` too. Keep that assertion.
2. `LoginForm` renders only from `state`. It doesn't read cookies or the URL and doesn't branch on why the login failed.
3. The raced path calls `cookies().delete(...)`, and a server action that changes cookies also sends the refreshed route tree back. Check by hand once, and record the result in the PR, that the error and the kept email survive that refresh. The form must not remount. Use CLK-151's stall hook in a dev build, or temporarily make `credentialsAccepted` delete the cookie and return `false`. **Owner/architect decision (open):** a wrong password could expire the session cookie as well. Both responses would then carry the same `Set-Cookie` and the same refresh, which also closes the one difference CLK-151's threat model accepts. Either way, the design requirement is the same: what the user sees is identical.

## 4. Invite (`/invite/[token]`)

`AuthShell`. Copy is kept where e2e asserts it.

| Case | Content |
|---|---|
| Valid, signed out | A 48px initials tile for the workspace (`rounded-lg bg-primary text-primary-foreground`, as in Settings, `aria-hidden`), 16px gap, `h1` "Join {workspace}", the sentence "You’ve been invited to join as {an admin\|a member}." Then two full-width `lg` links 8px apart: primary "Create an account to join" and outline "I already have an account", both with `className={cn(buttonVariants(...))}` so the outline keeps `border-input` (3.62 light, 3.91 dark). |
| Valid, signed in | Same header, then "Signed in as **{email}**" (14px, email 500), the `FormError` slot, and "Accept invite" (`lg`, full width, `pending`). |
| Invalid, used or expired | `h1` "Invite not available", the existing sentence, then a new outline `lg` link "Go to log in" (`/login`), full width, 24px below. |

## 5. Welcome (`/welcome`)

`AuthShell`. `h1` "Create a workspace" with the existing sentence ("You’re not a member of any workspace yet. Create one, or open an invite link from your team."). Then `FormError`, `Label` "Workspace name" over the input (`h-10 text-base md:text-sm`, `maxLength=80`, value kept on error), and "Create workspace" (`lg`, full width, `pending`). 24px below: a `Separator`, then one `text-sm text-muted-foreground` line "Signed in as **{email}**" (the page already has the session, so pass the email down) and the "Log out" ghost button, full width, with the same action as today.

## 6. Profile (`/profile`)

`PageContainer` at its default width, so the title lines up with every other page, and `PageHeader` "Profile". Below it are three **sections**. Each section is a row: a description column next to a card.

```
container >= 768px                                         < 768px
Your details              +--------------------------------+   Your details
How you appear to your    | (AR) Ada Rivera                |   How you appear ...
team, and the time zone   |      ada@example.com           |   +----------------------+
your entries use.         |--------------------------------|   | (AR) Ada Rivera      |
                          | Name      [______________]     |   | ...                  |
                          | Email     [______________]     |   +----------------------+
                          | Time zone [______________v]    |
                          | [Save changes]  ✓ Profile saved.|
--------------------------+--------------------------------+
Password                  | Current password [_________]   |
...                       | ...  [Change password]         |
```

| Part | Spec |
|---|---|
| Section row | The sections wrapper is an `@container`. Each section is `grid gap-4 @[768px]:grid-cols-[16rem_minmax(0,1fr)] @[768px]:gap-8`. 32px between sections, with a `border-t` (`--border`) and 32px top padding on the second and third. A container query, not `md:`, because with the sidebar the column is about 500px at a 768px viewport (tracker.md section 1). |
| Description column | `h2` `text-base font-semibold` (16/24), then one `text-sm leading-6 text-muted-foreground` sentence, max 65ch. |
| Card | `rounded-lg border bg-card shadow-xs p-5 @[768px]:p-6`. Form controls inside are `w-full max-w-md`. |
| Inputs and select | Default 36px (`h-9`), `text-base md:text-sm` so iOS doesn't zoom. |
| Success | `role=status`, rendered **only while there is a message** (e2e expects no status before a save, and one at a time). It sits on the actions row: `flex flex-wrap items-center gap-x-3 gap-y-2` with the button, `text-sm text-success` (6.74 light, 8.88 dark) and a 16px `CircleCheck` with `aria-hidden`. It wraps under the button when it doesn't fit. It appears beside the button, so nothing above it moves. It clears on the next submit. This replaces `FormStatus`'s `bg-primary/10` block. |
| Error | `FormError` at the top of the card, above the first field. It pushes the fields down, which is accepted for errors: the message must be seen first. The user's typed values stay, except passwords. |
| Pending | `Button pending` on the section's button; `aria-busy` on that form. |

### 6.1 Your details

Description: **"How you appear to your team, and the time zone your entries use."**
Card, top to bottom:
1. **Identity row**: a 56px initials circle (`rounded-full bg-primary text-primary-foreground text-lg font-semibold`, `lib/initials.ts`, `aria-hidden`; the same mark as the account menu) next to the saved name (16/600, truncate) over the email (14px `muted-foreground`, truncate). It shows what is saved, not what is being typed. Then a 20px gap and a `border-t` that spans the card.
2. **Name**: `Label` "Name", `Input`, `maxLength=80`, `required`.
3. **Email**: `Label` "Email". The input stays `disabled` and `readOnly` (e2e asserts `toBeDisabled`), restyled as `disabled:opacity-100 disabled:bg-muted disabled:text-muted-foreground` (5.45 light, 6.96 dark). Hint: "You log in with this address."
4. **Time zone**: `Label` "Time zone", `NativeSelect`. Hint: "Dates and times in Hourglass use this zone."
5. Actions row, 24px below: "Save changes" (default size) and the "Profile saved." status.

### 6.2 Password

Description: **"Changing it signs you out on every other device."**
Card: Current password, New password (hint "At least 8 characters.", `aria-describedby`), Confirm new password. All three are `type=password`; `autoComplete` values unchanged. Actions row: "Change password" (default size, primary). After a successful change, the page reloads at `?password=changed` and the status "Password changed. You're signed out on every other device." shows on the actions row from the first render, so nothing shifts. Errors use the server's text in `FormError`, and all three fields are cleared.

### 6.3 Sessions

Description: **"Signed in on another computer or phone? End every session except this one."** (moved out of the card).
Card: one line "This device stays signed in." (`text-sm`), then 16px below an actions row with the outline "Log out other devices" button (default size) and the status "Signed out of every other device."

### 6.4 Loading, responsive, dark

- `profile/loading.tsx` mirrors this layout: a header skeleton, then three section rows, each with two text bars in the description column and a card skeleton of the final height (measure the built cards at 1440 and match within 8px). Under reduced motion the skeleton is static.
- At 375: every section stacks, the cards are full width with 20px padding, and the status wraps under its button.
- Dark: the page is `background`, the cards are `card` (lighter) with `--border` and no shadow (direction section 5).

## 7. Light and dark, region by region

| Region | Light | Dark |
|---|---|---|
| Auth form pane (all widths) | `card` #ffffff | `card` #111718 |
| Auth showcase (from `lg`) | `sidebar` #f0f4f5, `border-l` `sidebar-border` | `sidebar` #0d1313, `border-l` `sidebar-border` |
| Showcase replicas | `card`, `--border`, `shadow-xs` | `card`, `--border`, no shadow |
| Profile page / cards | `background` / `card` + `shadow-xs` | `background` / `card` (lighter), no shadow |
| Read-only and disabled fields | `muted` fill | `muted` fill |

Every screen is checked in both themes. The showcase must not be the brightest thing on the page in dark: it sits on `sidebar`, which is darker than the form pane.

## 8. Contrast, measured

The method is the one `docs/design/contrast.mjs` uses, applied to the dev token values. Needs 4.5:1 for text and 3:1 for control borders and focus.

| Pair | Light | Dark | Result |
|---|---|---|---|
| Body text, `foreground` on `card` | 17.65 | 16.10 | pass |
| Showcase headline, `foreground` on `sidebar` (new) | 15.97 | 16.73 | pass |
| Showcase sentence, `muted-foreground` on `sidebar` (new) | 5.61 | 8.20 | pass |
| Footer, helper and meta text, `muted-foreground` on `card` | 6.20 | 7.89 | pass |
| Links, `primary` on `card` (also underlined) | 5.53 | 8.80 | pass |
| `FormError` text, `destructive` on `card` | 5.89 | 6.75 | pass |
| Success status, `success` on `card` | 6.74 | 8.88 | pass |
| Input and outline borders, `input` on `card` | 3.62 | 3.91 | pass |
| Focus ring, `ring` on `card` | 4.28 | 8.17 | pass |
| Primary button, Stop pill, initials, `primary-foreground` on `primary` | 5.38 | 9.42 | pass |
| Disabled email, `muted-foreground` on `muted` | 5.45 | 6.96 | pass |
| Invited email (read-only), `foreground` on `muted` | 15.51 | 14.21 | pass |

Decorative only: form pane against showcase, 1.10 light and 1.04 dark, with the `sidebar-border` line (1.20 and 1.29) marking the edge. No new colour tokens. The project dots come from the project palette, and each sits next to a name.

## 9. e2e selectors: unchanged and changed

Unchanged: labels "Email", "Password", "Your name", "Workspace name", "Name" (exact), "Time zone", "Current password", "New password" (exact), "Confirm new password". Buttons "Log in", "Create account", "Create workspace", "Accept invite", "Save changes", "Change password", "Log out other devices", "Log out". Links "Create an account", "Create an account to join", "I already have an account". Headings "Log in", "Join {workspace}", "Invite not available", "Create a workspace", and "Profile" (level 1). The sentence "invited to join as an admin". Test id `form-error`. The `role=status` texts "Profile saved.", "Password changed. You're signed out on every other device." and "Signed out of every other device.". The disabled email.

Changed: no selector a spec uses today. The pending labels "Logging in…" and "Creating account…" go away (nothing selects them). New text: the auth sentences, the showcase (`aria-hidden`, so role and label queries can't find it), the "Signed in as" lines, "Go to log in", the profile descriptions and hints, and the identity row. The identity row's name is plain text, not a label, so `getByLabel("Name", { exact: true })` still finds one element.

## 10. Acceptance criteria (part of CLK-65)

- [ ] `AuthShell` (`components/layout/auth-shell.tsx`) is the only auth layout. Log in, sign up, invite (all three cases) and welcome use it, and the three copies are gone.
- [ ] From 1024px wide: form pane on the left, showcase on the right with `aria-hidden` and no tab stops. Below 1024: form pane only, logo top-left, no card inside the page.
- [ ] Dark: the form pane is lighter than the showcase; profile cards are lighter than the page.
- [ ] Auth titles are 24px; auth inputs are 40px, with 16px text below 768px; inline links are underlined.
- [ ] A failed log in or sign up keeps email, name and workspace name and clears the password. e2e asserts the email value after a bad login.
- [ ] **A raced login (CLK-151) looks exactly like a wrong password**: `logIn` builds its state in one place, CLK-151's L1 `toEqual` stays and covers `fields`, and the PR records the manual check from section 3.4 item 3 (the error and the kept email are still on screen).
- [ ] Rate-limited log in and sign-up use the same `FormError` and keep the email. The button is not disabled.
- [ ] Pending: `Button pending` on every auth and profile submit. The button keeps its width and accessible name and sets `aria-busy`.
- [ ] Invite: "I already have an account" shows its `border-input` border in light and dark; the invalid case has "Go to log in".
- [ ] Welcome shows "Signed in as {email}".
- [ ] Profile: the title lines up with the other pages' titles at 1440 and 1024. Three sections, side by side from a 768px container. The success status sits on the button row: Name's y-position is the same before and after "Profile saved." (measure it). There is no `status` element before a save.
- [ ] `profile/loading.tsx` matches the new layout heights within 8px.
- [ ] At 1440, 1024, 768 and 375, light and dark: no horizontal scroll and nothing clipped. Sign-up at 375×667 scrolls the page.
- [ ] After shots in `docs/pr-shots/CLK-65/`, named `<screen>-<state>-<theme>-<width>.png`, cover: log in (empty, error, rate-limited, pending, focus), sign up (empty, invite, error), invite (signed out, signed in, invalid), welcome (empty, error), and profile (default, saved, password changed, error). Each 1440 shot sits next to its `before/dev-1209/` counterpart in the PR, and `pnpm test:visual:update` is committed for login, signup and profile.
- [ ] The section 8 pairs hold (nothing adds a colour); the section 9 selectors are unchanged.

## 11. Alternatives rejected

- **Keep the centered card and restyle it** (the #124 spec): the cheapest option, but the owner already sees the new tokens in it and says nothing changed. The composition is what reads as "template".
- **A teal brand panel with white text** in place of the neutral showcase: very visible, but a large accent area breaks "one accent, colour means something" (direction section 1). In dark it becomes the brightest block on the screen. The product replica gets the attention instead and stays quiet.
- **A screenshot or illustration in the panel**: it goes stale with every redesign, needs a light and a dark version, and the direction rules out illustration. Markup built from tokens follows the theme for free.
- **Form on the right, panel on the left**: this puts the content you read before the form you act on. With the form on the left, the logo stays top-left, as in the app.
- **The split from `md`**: at 768 the form pane would be about 330px, below a comfortable 40px form. The showcase is a bonus, so it only appears from `lg`.
- **A rate-limit countdown that disables the button**: new client behavior, it drifts from the server's clock, and the disabled state can't explain itself. The server's sentence already gives the wait.
- **Focus moved to Password after a failed login**: it raises the phone keyboard over the error. `role=alert` announces the error instead.
- **A section nav or tabs on Profile**: three short sections fit on one scroll. Tabs would hide Password, the section people come here for after a leak.
- **Social sign-in or SSO buttons**: they don't exist and would be decoration.

## 12. Follow-ups for the PM (not in this ticket)

1. Show and hide password, with an accessible name that doesn't contain "Password" (for example "Show").
2. A shared toast (also in `catalog-and-team.md`). Profile statuses can stay inline.
3. Visual baselines for invite, welcome and the 375 widths (the suite covers log in, sign up and profile at 1440 only).
4. `buttonVariants` should wrap its result in `cn()` at the source.
5. `Input` primitive: `text-base md:text-sm` for every field (shadcn's own default), so each form doesn't pass it by hand. This changes every baseline, so it is its own ticket.
6. Forgot password doesn't exist. No link is invented here.
