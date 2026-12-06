# Design research: reference products and design systems (CLK-62)

Captured 2026-12-06 by the designer for CLK-62. Screenshots are in [`docs/reference/`](../reference/) (`ref-*.png`, 1440×900, light, headless Chromium). Internal reference only: nothing here ships in the app, and we copy no brand's name, logo, illustrations, copy or palette.

**What was and wasn't looked at.** The seven `ref-*` shots are public marketing or documentation pages, because the real apps of Toggl, Harvest and Linear sit behind sign-ins we don't have. Harvest's hero shows its week view and Toggl's shows two report cards, so some product UI is visible, but not enough to judge row density. Facts below are either read off the screenshots or measured with `getComputedStyle` on the live page (marked *measured*). Where a claim comes from general knowledge of the system rather than this capture, it says so. The functional reference for layout and behavior stays the owner-provided Clockify set in `docs/reference/README.md`.

Our own app today is captured in [`docs/design/before/`](before/) (1440×800, light and dark, populated and empty, 9 app screens plus log in and sign up).

## Review

| # | Reference | File | Why it's here | Adopt | Avoid |
|---|---|---|---|---|---|
| 1 | Toggl Track (time tracker) | `ref-toggl-track.png` | Closest product category; the timer is the hero | Project color as the main scanning cue; a big, unmissable start control; a plain-language, friendly voice | A saturated lime and purple brand, warm off-white pages (`#f8f7f1`, *measured*), pill-everything shapes and confetti illustrations: all brand, none of it function. The capture also caught a cookie banner; ignore the lower third |
| 2 | Harvest (time tracking and invoicing) | `ref-harvest.png` | Freelancer and agency customers, like ours | Day/Week/Calendar switch beside the date range; a week-total column and daily totals; restrained app chrome around the data | A serif display face, orange fills behind white entry text (low contrast), and a hero tone that has no place inside the app |
| 3 | Linear (issue tracker) | `ref-linear.png` | Best-in-class dark theme and density | Dark elevation by lightness steps plus hairline borders instead of shadows; keyboard-first; tight tracking only on large headings; quiet, one-accent palette | Its near-black page (`#08090a`, *measured*) with low-contrast grey text: pretty, fails our AA bar. Marketing-scale display type and pill buttons (`9999px`, *measured*) |
| 4 | shadcn/ui dashboard example | `ref-shadcn-dashboard.png` | It is the component base we already use | Card pattern (title, muted description, content, footer); sidebar with small group labels; stat tiles with one muted line; one `--radius` knob (buttons 8px, *measured*) | The stock black primary and untinted neutrals, and the default `ring-ring/50` focus glow, which is too faint on light (see "Where we are today") |
| 5 | Vercel Geist (design system) | `ref-vercel-geist.png` | A mature token system for a data-dense product | Role-named color tokens (background, border, text, solid) so a component never picks a raw swatch; a 4px-radius, flat look for dense tables; `tabular-nums` for figures | Its sharper 4px controls (*measured*): cold for a tool people live in all day. Its bespoke font, which would add a dependency |
| 6 | Radix Colors (scale model) | `ref-radix-colors.png` | The clearest published model of what each step of a color scale is *for* | The idea (general knowledge of the system, not read from this capture) that steps have jobs: app background, subtle background, component backgrounds for rest, hover and active, borders for decorative, control and hover, solid fill, text. That is exactly our `background / card / muted / accent / border / input / primary` split | Importing the 12-step scales: more tokens than 9 screens need, and it would not map onto shadcn's names |
| 7 | GitHub Primer (design system) | `ref-github-primer.png` | A mature system for a dense, text-heavy product, with documented accessibility | The system font stack at small sizes (*measured*: `-apple-system, "system-ui", "Segoe UI", Helvetica…`, 6px radius); separate decorative and control border roles | Its link-blue everywhere and GitHub-specific component names |
| 8 | Clockify (functional reference, in repo) | `docs/reference/*.png` | The product we clone functionally | Layout and behavior: timer bar on top, day cards with totals, left navigation, filter bar over a table, inline add rows | Its look. Also its unlabeled icon-only mode switches, a crowded toolbar, and low-emphasis row actions. Never its name, logo, colors or copy |

## What this means for Hourglass

1. **One brand accent, everything else neutral.** Toggl and Harvest show that loud brands are a choice we don't need; Linear and shadcn show how far a single accent plus tinted neutrals goes. We keep our existing teal (it is already the logo) and tint the neutrals toward it.
2. **Role-named tokens, with the border role split in two.** Radix and Primer both separate quiet dividers from control borders. Our app uses one dark-mode `--border` at lightness 0.52 for everything, which is why dark mode looks boxed in. The split is the biggest single visual win and is also the correct reading of WCAG 1.4.11.
3. **System fonts, tabular numbers.** Primer and Linear's body text is system-like at 13–14px. Our users read durations all day, so alignment of digits matters more than a typeface.
4. **Elevation differs per theme.** Light uses hairline plus a very faint shadow; dark uses lightness steps (Linear's approach) because shadows vanish on dark surfaces.
5. **Color is never the only signal.** Toggl and Harvest lean on project color. We keep project dots but always pair them with the project name.

## Where we are today (measured on dev, `docs/design/before/`)

- **Dark mode inverts elevation.** `<main>` is `bg-muted/40` (`src/components/shell/app-shell.tsx`), which composites to a page lighter than the header, sidebar and cards sitting on it. Cards should be lighter than the page, not darker.
- **Borders are doing two jobs.** Light `--border` and `--input` are both 1.26:1 against white (invisible inputs fail WCAG 1.4.11); dark `--border` is 3.24:1 (heavy outlines on every card and table) and dark `--input` is 2.97:1 against the card (a near-miss).
- **Muted text on muted fill fails AA** in light: 4.34:1 (needs 4.5). It is used in table headers and row meta.
- **The focus ring is a 50% alpha glow** (`ring-3 ring-ring/50`): 1.55:1 against the light page, so keyboard focus is hard to see.
- **Hover is an alpha fade** (`hover:bg-primary/80`), which lowers the label contrast on hover and varies with the surface behind.
- **Type and density:** the page title is 24/32 semibold, body 14, controls 32–36px with `0.8rem` small text. Table headers are small uppercase with letter-spacing, which reads shouty and costs legibility. The timer digits are bold monospace.
- **Empty states** are a dashed box with one grey line; no title, no action (the Reports placeholder even says "Coming in a later ticket", which is internal talk shown to customers).
- **Palettes disagree:** light neutrals have zero chroma while dark neutrals are tinted at hue 200, so the two themes feel like different products. The `--chart-1..5` ramp is five lightnesses of one hue, which can't separate series.

Numbers come from `node docs/design/contrast.mjs now` (baseline) and are listed in full in `direction.md`.
