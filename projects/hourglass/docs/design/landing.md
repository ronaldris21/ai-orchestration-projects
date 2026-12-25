# Landing page (CLK-100)

`/` is the public page for people without a session. `src/proxy.ts` sends everyone else to `/tracker`.

- **Structure.** `src/app/(marketing)/` holds the route. `src/components/marketing/` holds sections that know nothing about time tracking. Every word, link and picture is in `src/config/landing.ts`.
- **Words.** Say only what the app does today. No customer names, quotes, numbers or prices that are not real. There is one plan and it is free (`docs/vision.md`); add a plan to `PRICING.plans` when the owner sets one.
- **Look.** The app's own tokens, buttons and type, in both themes. One left column, and the product pictures at full width. No motion.
- **Rendering.** The page is rendered per request, not prerendered: the script policy needs a fresh nonce in each response (`src/lib/csp.ts`). It reads no database.

## The pictures

Real screens of the app with demo data (`tests/landing-shots/shots.spec.ts`), at three widths and in both themes. Of each picture below the first view, a visitor downloads one of the six files. The first view's picture loads at once with high priority, so two of its files are fetched: both themes at the visitor's width. Take them again after a change to the tracker, the timesheet or the summary report:

```
pnpm build && pnpm exec tsx scripts/e2e.ts --config tests/landing-shots/playwright.config.ts
pnpm build && pnpm test:visual:update -g "landing page"
```
