# Screen spec: page not found and error pages

Ticket CLK-207. Applies [`direction.md`](direction.md) §8 (error state) to the pages a user reaches when something goes wrong. Evidence: [`gap-audit-2026-12-10.md`](gap-audit-2026-12-10.md) gap 3, shots `docs/screenshots/audit-2026-12-10/not-found-app-*` and `error-boundary-reconstructed-*`.

## 1. What is wrong today (dev @ 8116659)

1. **There is no `not-found.tsx`.** An unknown URL (a mistyped link, a deleted bookmark) renders Next's built-in "404 | This page could not be found." in 12px system text, in pure white or pure black. There is no logo, no navigation and no way back, and it doesn't use our tokens. A logged-out visitor is sent to log in first, so this is the logged-in experience.
2. **The only route error boundary is `src/app/error.tsx` at the root.** A failing query on any app page replaces the root layout's children, so the sidebar, the top bar and the logo all disappear. The user is left with a 20px title, "Reference: …" and "Try again". If Try again fails again, they have to edit the URL to leave.
3. **`global-error.tsx` has no theme**, so a user in dark mode gets a white page. Its copy doesn't say what to do.

## 2. One building block: `StatusPage`

A component in `src/components/status-page.tsx` (or `components/layout/`) that both pages and both error boundaries use. Content, top to bottom, centered in its frame with **48px** of space above (direction §8):

| Part | Spec |
|---|---|
| Icon | lucide, 24px, `aria-hidden`, inside a 48px `rounded-full` circle. Not found: `Compass` in `muted-foreground` on `muted`. Error: `TriangleAlert` in `destructive` on `muted`. (Measured pairs in §6.) |
| Title | `h1`, page title role: 24/32, 600, `tracking-tight`. One per page. |
| Sentence | 14/24 (`leading-6`), `muted-foreground`, max 45ch, centered. |
| Actions | One row, 8px gap, centered: one **primary** button (`size="lg"`, 40px) and at most one **outline** button. |
| Reference (errors only) | 12px meta under the actions: "Reference: `<code data-testid="error-digest">…</code>`", `font-mono` allowed for the code only. Without a digest: "No reference (browser error)", as today. |

The container is `max-w-md`, `text-center`, `gap-3` between title and sentence, `gap-6` before the actions. No card border (it isn't a form), no illustration, no emoji.

## 3. The four places

| Route file | Frame | Title | Sentence | Primary | Secondary |
|---|---|---|---|---|---|
| `src/app/(app)/not-found.tsx` (and `notFound()` calls inside the app) | **Inside the app shell**: sidebar and top bar stay. `PageContainer` with `StatusPage` | Page not found | The link may be broken, or the page may have moved. | Go to Time tracker (`/tracker`) | none |
| `src/app/not-found.tsx` (any URL that matches no route) | Centered on `background`, with the `Logo` (brand) 32px above the block, the same frame as the auth pages. The shell can't render here because no `(app)` layout matched | Page not found | The link may be broken, or the page may have moved. | Go to Time tracker (`/tracker`; the proxy sends a logged-out visitor to log in) | none |
| `src/app/(app)/error.tsx` (**new**: errors inside the app keep the shell) | Inside the app shell, `PageContainer` | Something went wrong | This page couldn't load. Try again, or pick another page from the menu. | Try again (`reset()`) | Go to Time tracker |
| `src/app/error.tsx` (root, stays for errors outside `(app)`: auth, invite, welcome) | Centered with the `Logo`, as the root not-found | Something went wrong | This page couldn't load. Try again in a moment. | Try again | none |
| `src/app/global-error.tsx` | As the root error, plus its own `<html>`. It **follows the system theme**: it can't run the nonce'd theme script (it is a client component with no request headers), so it sets `class="dark"` on `<html>` from `matchMedia("(prefers-color-scheme: dark)")` in an effect, and the page background is set before paint with `color-scheme: light dark`. A user's explicit Light or Dark choice isn't honored on this last-resort page (accepted). | Something went wrong | Hourglass couldn't load. Try again in a moment. | Try again | none |

Rules:
- `ErrorBoundaryView` becomes `StatusPage` with the error copy. It never renders `error.message` (as today; `src/lib/error-log.ts` and the CLK-71 e2e depend on it).
- `data-testid="error-digest"` keeps its name and content (`scripts/lib/force-error.ts:24` reads it).
- The page `<title>`: "Page not found · Hourglass" / "Something went wrong · Hourglass" (metadata in the not-found files; `document.title` in the client boundaries).
- Focus: on load, focus doesn't move; the primary button is the first focusable element after the shell (the skip link from CLK-117, when it lands, targets `main`).
- Keyboard: Enter on the focused button activates it. Esc does nothing.

## 4. States

| State | Look |
|---|---|
| Try again pending | The Try again button shows the CLK-116 spinner, keeps its width, sets `aria-busy`, while `reset()` re-renders (wrap it in `startTransition`). |
| Try again fails again | Same page, same digest or a new one. No loop, no auto-retry. |
| Light / dark | Both themes on tokens: `background`, `foreground`, `muted`, `muted-foreground`, `destructive`, `primary`. |
| 375 | Same block, 16px page padding. The buttons stack full width (`flex-col`) when two are shown. |

## 5. Copy

| Key | Text |
|---|---|
| Not found title | Page not found |
| Not found sentence | The link may be broken, or the page may have moved. |
| Error title | Something went wrong (unchanged) |
| In-app error sentence | This page couldn't load. Try again, or pick another page from the menu. |
| Outside-app error sentence | This page couldn't load. Try again in a moment. |
| Global error sentence | Hourglass couldn't load. Try again in a moment. |
| Buttons | Try again · Go to Time tracker |
| Reference | Reference: {digest} · No reference (browser error) |

No error codes beyond the digest, and no "404" numeral as the headline (direction §8: no raw codes).

## 6. Contrast (from `docs/design/contrast.mjs`, direction §2)

| Pair | Light | Dark |
|---|---|---|
| `foreground` on `background` (title) | 16.92 | 17.28 |
| `muted-foreground` on `background` (sentence, reference) | 5.95 | 8.47 |
| `muted-foreground` on `muted` (not-found icon, 3:1 needed for a graphic) | 5.45 | 6.96 |
| `destructive` on `muted` (error icon) | **measure** (`destructive` on `background` is 5.64 / 7.25; `muted` is darker in light, so run the script with the pair added) | **measure** |
| `primary-foreground` on `primary` (button) | 5.38 | 9.42 |

The builder adds the `destructive`-on-`muted` pair to `contrast.mjs` and lists both results in the PR. It needs 3:1 (a graphic), and both are expected to clear it easily.

## 7. Acceptance criteria (CLK-207)

- [ ] `/this-page-does-not-exist` while logged in renders the root not-found of section 3 (logo, `h1` "Page not found", sentence, "Go to Time tracker"), HTTP 404, in light and dark, using tokens only. Screenshot at 1440 and 375.
- [ ] A `notFound()` inside `(app)` renders inside the shell with the sidebar visible. If no app page calls `notFound()` today, this file exists and is covered by a unit render test.
- [ ] A server error on an app page (the CLK-71 `forceServerErrors` path on a throwaway DB) renders `(app)/error.tsx` inside the shell: sidebar and top bar visible, `h1` at 24px, both buttons, `error-digest` showing the digest. `tests/e2e/error-logging.spec.ts` and `pnpm prove:error-log` pass unchanged.
- [ ] `global-error.tsx` renders dark when the OS prefers dark (Playwright `colorScheme: "dark"`), light otherwise.
- [ ] No page here renders `error.message` or a raw status code (unit test on `StatusPage` with an error whose message is a canary).
- [ ] Try again shows the spinner and `aria-busy` while pending.
- [ ] Visual baselines added: root not-found and in-app error (light and dark, 1440), root not-found at 375.
- [ ] Contrast pairs of section 6 measured and listed in the PR. `destructive` on `muted` ≥ 3:1 in both themes.

## 8. Alternatives rejected

- **A big "404" numeral as the headline**: a common pattern, but it's a raw code (direction §8) and it means nothing to a non-technical user. Rejected.
- **An illustration** (a lost hourglass): it would add a brand moment, but direction §8 rules illustrations out for every state and there is no illustration system to draw from. Rejected. If the owner revises the direction toward a stronger signature (gap audit §0.3), revisit.
- **Auto-retry on error**: it hides real outages and can hammer a failing database. Rejected. One explicit Try again.
- **Keep the single root error boundary**: simpler, but the user loses the navigation, which is the one way out. Rejected for `(app)/error.tsx`.
- **Redirect unknown URLs to /tracker**: quietly hides broken links, and the user never learns their bookmark is stale. Rejected.
