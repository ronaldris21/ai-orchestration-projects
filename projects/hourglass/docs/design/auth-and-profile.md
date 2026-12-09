# Screen spec: log in, sign up, invite, welcome and profile

Group 3 of `direction.md` section 10. Ticket CLK-65 ([CLOCK-68](https://ronaldris.atlassian.net/browse/CLOCK-68)). Depends on CLK-63 (merged). Independent of CLK-64: the `touches` do not overlap and this file needs none of CLK-64's new parts. Inherits [`tracker.md`](tracker.md); where this file and `direction.md` disagree, this file wins for layout.

**Before** (`origin/dev` at 9ea4a29, `pnpm pipeline preview`): [`before/dev/`](before/dev/), named `<screen>-<state>-<theme>-<width>.png`: `login-*`, `login-error-*`, `login-focus-light-1440`, `signup-*`, `signup-invite-light-1440`, `invite-valid-signed-out-light-1440`, `invite-invalid-*`, `profile-*`, `profile-saved-*`. Not captured: `/welcome` (it needs a signed-in user with no workspace; its markup is the same as the auth card, see section 5) and the signed-in invite page. Oldest 1440 shots (pre-CLK-63): [`before/`](before/). Pixel baselines: `tests/e2e/visual/__screenshots__/darwin/{login,signup,profile}-{light,dark}.png`. **After**: `docs/pr-shots/CLK-65/<state>-<theme>-<width>.png`.

## 1. What is wrong today (measured on dev)

1. **The card is darker than the page in dark mode.** The page is `bg-muted/40`, the card `bg-background`: light looks fine, dark inverts elevation (`before/dev/login-dark-1440.png`), which `direction.md` section 2 names as the bug to fix. On light the card is not white either.
2. **Three copies of one layout.** `(auth)/layout.tsx`, `invite/[token]/page.tsx` and `welcome/page.tsx` each repeat the same centered logo-plus-card markup.
3. **A failed submit wipes what you typed.** React clears an uncontrolled form after a form action, so after "Invalid email or password." the email field is empty (`login-error-light-375.png`). `direction.md` section 8 says to keep the user's input.
4. **The outline button on the invite page has no border** (`invite-valid-signed-out-light-1440.png`, "I already have an account"). `buttonVariants()` is called on a `Link` without going through `cn()`, so `border-transparent` and `border-input` both apply and the transparent one wins. Fix at the call site (section 4); fixing `buttonVariants` itself is a follow-up.
5. **Type and sizes.** Titles are 20px (`text-xl`); the direction's page title is 24/32. Inputs are 14px: iOS Safari zooms the page on focus for any input under 16px. The "Log in" and "Create account" links inside sentences are told apart from the text by colour only (WCAG 1.4.1). The invited email in sign-up is `readOnly` but looks editable.
6. **Profile.** The form is `max-w-3xl` and centered, so the title jumps right of every other page's left edge (`profile-light-1440.png`, title at x=472 against x=280 elsewhere). "Profile saved." is a full-width block that pushes the fields down when it appears (`profile-saved-light-1440.png`: layout shift, and `bg-primary/10` is a tint nobody measured). The disabled email is `opacity-50`. Nothing tells the user why the email cannot change.
7. **Dead ends.** "Invite not available" has no way out. The welcome page does not say which account is signed in, so a user who joined with the wrong account cannot tell.

## 2. One auth frame

Extract `AuthShell` to `src/components/layout/auth-shell.tsx` (neutral folder, like `page.tsx`, so CLK-100's `(marketing)` pages may use it). `(auth)/layout.tsx`, `invite/[token]/page.tsx` and `welcome/page.tsx` all render it. The duplicated markup goes.

| Part | Spec |
|---|---|
| Page | `min-h-dvh`, `bg-background`, `flex flex-col items-center justify-center gap-6 px-4 py-10`. It scrolls when the form is taller than the window (sign-up at 375 by 667). Logo above the card, centered, unchanged (`components/brand/logo.tsx`). |
| Card | Inside `<main>`. `w-full max-w-sm rounded-xl border bg-card shadow-xs`, padding 20px below `sm`, 24px from `sm`. Light: white on the tinted page. Dark: `card` one step lighter than the page. No `shadow-sm`: `shadow-xs` per direction section 5. |
| Title | The card's `h1`, `text-2xl font-semibold tracking-tight` (24/32). At most one muted sentence under it (14px `muted-foreground`, `leading-6`). |
| Spacing | Title block to form 24px; fields 16px apart; label to field 6px; submit button 8px below the last field; footer link 24px below the button. |

Rejected: a split screen with a brand panel (needs illustration and copy; the landing page, CLK-100, owns marketing), and a card with no border on mobile (the page and card tokens are close in light; the border keeps the edge).

## 3. Log in and sign up

Both: `Label` over `Input`, inputs `h-10 text-base` (40px and 16px: no iOS zoom, and the same height as the `lg` submit button), `min-w-0 w-full`. Do not change the `Input` primitive for this; pass the classes on the auth forms.

### 3.1 Log in (`/login`)

Title "Log in". Order: title, `FormError` (when set), Email, Password, "Log in" (`Button size=lg`, full width), footer.
- Email: `type=email`, `autoComplete=email`, `required`. Password: `autoComplete=current-password`, `required`.
- Footer: "New to Hourglass? Create an account", `text-sm text-muted-foreground`, the link `font-medium text-primary underline underline-offset-4`. The `next` parameter is kept in the link as today.
- Do not add a show-password toggle in this ticket: an icon button labelled "Show password" would match `getByLabel("Password")` in the e2e specs and break strict mode. See follow-ups.

### 3.2 Sign up (`/signup`, and `/signup?invite=`)

Title "Create your account", or "Join {workspace}" with an invite. Fields in order: Your name, Email, Password (hint under it: "At least 8 characters.", `id="password-hint"`, `aria-describedby` on the input; the hint is `text-xs muted-foreground`), Workspace name (not shown with an invite; placeholder "e.g. Acme Studio" as today). Button "Create account". Footer "Already have an account? Log in" (same link style; with an invite it keeps `?next=/invite/{token}`).
- **Invited email** is `readOnly` and styled as read-only: `bg-muted text-foreground`, no focus ring change (it can still take focus), with `text-xs muted-foreground` under it: "Your invite was sent to this address." The value is still submitted.
- Labels, names and `autoComplete` values stay exactly as today (`name`, `email`, `new-password`).

### 3.3 Errors, pending and focus (both forms)

| State | Look |
|---|---|
| Server error | `FormError` as it is (icon, `role=alert`, `destructive` text on `card`, 5.89 light, 6.75 dark), between the title and the first field. The text is the server's, unchanged. |
| Input kept | The action returns the submitted non-secret values with its error (`fields: { email, name, workspace }`) and each input uses them as `defaultValue`. **The password is never returned**; it is cleared. This edits `src/app/(auth)/actions.ts` (inside this ticket's `touches`) and adds a field to the state type; no new data is stored. |
| Field-level | The server returns one message per submit, so no field is singled out. Native `required`, `minLength` and `type=email` still give the browser's own bubbles; leave them. |
| Pending | The button keeps its width (it is full width), changes its label ("Logging in…", "Creating account…" as today), shows the CLK-116 spinner before the label and is `disabled`; the form gets `aria-busy`. |
| Rate limited | Same `FormError`; the message already carries the wait time. |
| Focus | Solid 2px `--ring`, 2px offset, on inputs, buttons and links (primitives already do this). `login-focus-light-1440.png` is the before. Tab order is DOM order: fields, button, footer link. |
| Autofocus | None. On a phone it would raise the keyboard over the logo before the user has read the page. |

## 4. Invite (`/invite/[token]`)

`AuthShell`, then a card per case. All copy is kept because e2e asserts it.

| Case | Content |
|---|---|
| Valid, signed out | A 48px initials tile for the workspace (`rounded-lg bg-primary text-primary-foreground`, the same tile as Settings, `aria-hidden`), `h1` "Join {workspace}", "You’ve been invited to join as {an admin\|a member}." (with the curly apostrophe), then two full-width `lg` buttons: primary "Create an account to join", outline "I already have an account". **Both are links styled with `cn(buttonVariants(...))`**, so the outline keeps `border-input`. 8px between them. |
| Valid, signed in | Same header, then "Signed in as {email}" (14px, email 500), `FormError` slot, primary "Accept invite" (`lg`, full width), pending as in 3.3. |
| Invalid, used or expired | `h1` "Invite not available", the existing sentence ("This invite link is invalid, was already used, or has expired. Ask your workspace admin for a new one."), and a new outline `lg` link "Go to log in" (`/login`). |

## 5. Welcome (`/welcome`)

`AuthShell`. `h1` "Create a workspace"; sentence kept ("You’re not a member of any workspace yet. Create one, or open an invite link from your team."); `FormError`; `Label` "Workspace name" over the input (`h-10 text-base`, `maxLength=80`); primary "Create workspace" (`lg`, full width; pending as in 3.3). Below, 24px down, a `Separator`, then one muted line "Signed in as {email}" (the page already has the session; pass the email down) and the "Log out" ghost button (full width, unchanged action).

## 6. Profile (`/profile`)

`PageContainer` at its default width, so the title aligns with every other page; the card is `max-w-2xl` and left aligned. `PageHeader` "Profile".

One card (`rounded-lg border bg-card p-5 shadow-xs`, 24px from `md`):

| Row | Spec |
|---|---|
| Identity | A 56px initials circle (`rounded-full bg-primary text-primary-foreground`, `lib/initials.ts`, `aria-hidden`) beside the current name (16/600, truncate) over the email (14 `muted-foreground`). Static: it shows what is saved, not what is being typed. |
| Name | `Label` "Name", `Input`, `maxLength=80`, `required`. Width `max-w-md`. |
| Email | `Label` "Email", the input stays **`disabled` and `readOnly`** (the e2e spec asserts `toBeDisabled`), restyled `disabled:opacity-100 disabled:bg-muted disabled:text-muted-foreground` (5.45 light, 6.96 dark) with `text-xs muted-foreground` under it: "You log in with this address." |
| Time zone | `Label` "Time zone", `NativeSelect` (`w-full max-w-md`), helper "Dates and times in Hourglass use this zone." |
| Actions | `Button` "Save changes" (default 36px, left aligned, 24px below the last field). To its right, `role=status` text "Profile saved." (`text-sm text-success`, 16px check icon `aria-hidden`), **rendered only after a save** (the e2e spec expects zero `status` elements before). It sits on the button's row, so nothing moves when it appears. It clears at the next submit. |
| Error | `FormError` at the top of the card, as today. Pending: spinner in the button, width kept, `aria-busy` on the form. |

At 375 the card is full width with 20px padding, fields full width, the status wraps under the button if it must. Name and time-zone controls are 36px (`default`); this page is not an entry flow, so no 16px override is needed here, but iOS still zooms 14px inputs: use `text-base md:text-sm` on the Name input and the select.

## 7. Acceptance criteria (add to CLK-65)

- [ ] Spec: `docs/design/auth-and-profile.md` followed; `AuthShell` is the only place the auth layout exists (three duplicates removed).
- [ ] Dark mode: the card is lighter than the page on every auth screen.
- [ ] A failed log in or sign up keeps email, name and workspace name and clears the password (an e2e assertion on the email value after a bad login; the existing specs pass unchanged).
- [ ] "I already have an account" shows its `border-input` border, light and dark.
- [ ] Inputs on auth screens are 16px; titles 24px; inline links underlined.
- [ ] Profile: title aligns with the other pages at 1440 and 1024; "Profile saved." causes no layout shift (measure the position of Name before and after a save); no `status` element before a save.
- [ ] At 1440, 1024, 768 and 375, light and dark: no horizontal scroll, nothing clipped; sign-up at 375 by 667 scrolls inside the page, not the card.
- [ ] States in the after shots: log in (empty, error, pending, focus), sign up (empty, invite, error), invite (valid signed out, valid signed in, invalid), welcome (empty, error), profile (default, saved, error).
- [ ] Pairs in section 8 measured; `pnpm test:unit` theme-contrast green.
- [ ] After shots in `docs/pr-shots/CLK-65/` named `<state>-<theme>-<width>.png`, side by side with `before/dev/`; `pnpm test:visual:update` committed for login, signup and profile.
- [ ] The e2e selectors in section 9 are unchanged.

## 8. Contrast, measured

Same method as `direction.md`. Needs 4.5 for text, 3 for control borders and focus.

| Pair | Light | Dark | Result |
|---|---|---|---|
| Body text on the auth card, `foreground` on `card` | 17.65 | 16.10 | pass |
| Links, `primary` on `card` (also underlined) | 5.53 | 8.80 | pass |
| Footer and helper text, `muted-foreground` on `card` | 6.20 | 7.89 | pass |
| Error text in `FormError`, `destructive` on `card` | 5.89 | 6.75 | pass |
| Input border, `input` on `card` | 3.62 | 3.91 | pass |
| Focus ring, `ring` on `card` | 4.28 | 8.17 | pass |
| Primary button label, `primary-foreground` on `primary` | 5.38 | 9.42 | pass |
| Read-only and disabled fields, `muted-foreground` on `muted` | 5.45 | 6.96 | pass |
| "Profile saved.", `success` on `card` | 6.74 | 8.88 | pass |
| Initials tile and circle, `primary-foreground` on `primary` | 5.38 | 9.42 | pass |

Nothing in this group adds a colour. The only failing tint in the old code is `bg-primary/10` behind "Profile saved." (text on it is not measured anywhere); it is removed.

## 9. What must not change (e2e selectors) and what does

Unchanged: labels "Email", "Password", "Your name", "Workspace name", "Name", "Time zone"; buttons "Log in", "Create account", "Create workspace", "Accept invite", "Save changes", "Log out"; link names "Create an account to join" and "I already have an account"; headings "Join {workspace}", "Invite not available", "Create a workspace", "Profile"; the sentence "invited to join as an admin"; test id `form-error`; `role=status` "Profile saved."; the disabled email.

Changed on purpose: nothing a spec selects. New: "Signed in as" lines, "Go to log in" link and the helper sentences. `src/app/(auth)/actions.ts` returns extra fields on error; its unit and e2e tests keep asserting the error string.

## 10. Alternatives rejected

- **A show-password toggle**: expected on phones, but its accessible name collides with `getByLabel("Password")` and the e2e specs. A follow-up can do it with a name that does not contain "Password" (for example "Show") or by updating the specs deliberately.
- **Controlled inputs instead of echoing values from the action**: keeps the text too, but adds client state and a hydration path to forms that work today without JavaScript. Echoing the non-secret values keeps the progressive-enhancement behavior.
- **Autofocus on the first field**: raises the mobile keyboard before the page is read. Not worth the saved tap.
- **Social sign-in buttons and a marketing panel**: no such feature exists; they would be decoration.
- **A settings-style two-column profile with sections (Account, Preferences)**: three fields do not need navigation. One card.

## 11. Follow-ups for the PM (not in this ticket)

1. **Show or hide password** with an accessible name that does not contain "Password".
2. **Shared toast** (also listed in `catalog-and-team.md`): "Profile saved." can move from inline to it.
3. **Visual baselines** for `/invite/[token]`, `/welcome` and the 375 widths (the suite covers log in, sign up and profile at 1440 only).
4. `buttonVariants` should wrap its result in `cn()` so every call site merges; today only `<Button>` does.
5. Forgot password and change password flows do not exist; the screens have no place for them yet, and none is invented here.
