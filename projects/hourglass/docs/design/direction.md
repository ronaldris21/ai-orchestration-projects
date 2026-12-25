# Hourglass design direction

Status: **proposed, for approval by the orchestrator** (the owner has no design preference and delegated the decision to the team; see `human-required/open/20261206-0603-redesign-direction-fyi.md`, a non-blocking FYI). Ticket CLK-62 (Jira CLOCK-65). Research and the "before" state are in [`research.md`](research.md) and [`before/`](before/). Nothing in `src/` changes in this ticket: CLK-63, CLK-64 and CLK-65 apply it.

Hourglass is a tool people leave open all day to start a timer, fix an entry, and read a report. The design serves that: **calm, dense enough to scan, and never in the way of the next click.** Our brand is the teal hourglass; we keep it and make everything around it quieter.

## 1. Principles

1. **The timer comes first.** Starting, stopping and correcting time is one click or one keystroke from anywhere. Nothing decorative competes with it.
2. **Quiet chrome, loud data.** Neutral surfaces, one accent. Color means something (primary action, state, a project), never decoration.
3. **Scan, don't read.** Left-aligned text, right-aligned tabular numbers, 44px rows, sentence-case labels. Totals sit where the eye lands (day header, week header).
4. **Every state is designed.** Empty, loading, error, disabled and focus each have a specified look (section 8). A screen with only a happy path is unfinished.
5. **Keyboard and contrast are not extras.** WCAG 2.2 AA is the floor: 4.5:1 text, 3:1 control borders and focus, a visible focus ring everywhere, targets of at least 24×24px.
6. **Light and dark are one design.** Same hue family, same hierarchy, different lightness. If it looks right in only one, it isn't done.
7. **No layout shift.** Reserve space for what loads: skeletons match final heights, the system font stack has no swap, durations use tabular figures.

For each choice below, "Rejected" records the alternative we considered and why it lost. A builder who wants to deviate should have a better reason than the one written there.

## 2. Color

Everything maps onto the **existing shadcn token names** in `src/app/globals.css`. No new component library, no renamed tokens. Four tokens are *added* (`success`, `warning`, `info` and `destructive-foreground`) because the app already needs them (saved, billable, invite sent, a solid delete button, error vs warning) and the current set has no equivalent; add them to `@theme inline` the same way as the others.

**The key change: split the border into two roles.** shadcn already has two tokens, and today they are set to the same value.
- `--border`: *decorative* dividers (card edges, table rules, sidebar edge). Subtle by design (about 1.3:1). WCAG 1.4.11 does not require contrast for borders that are not the only way to identify a control.
- `--input`: *control* boundaries (text inputs, selects, checkboxes, outline buttons, the timer field). Must reach 3:1 against the surface it sits on. Today's `outline` button uses `border-border`; it must use `border-input`.

Rejected: keeping one border value at 3:1 (what dark mode does now). It makes every card and table row a hard outline, which is the main reason dark mode looks boxed in. Rejected: making all borders subtle, which fails 1.4.11 for inputs (today's light mode: 1.26:1).

**Brand hue stays teal (195).** Rejected: a new hue (indigo or orange). The logo, favicon and early customers' muscle memory are teal, and a new accent buys churn, not clarity. **Neutrals are tinted toward the brand hue (200, chroma ≤ 0.02) in both themes**, so the themes stop feeling like two products. Rejected: pure grey in light (today), which fights the tinted dark theme; and warm greys, which fight the teal.

**Elevation is surface lightness.** Light: page `background` (very light tint) under white `card`. Dark: page is the darkest, `card` one step lighter, `popover` another step. This also fixes today's dark-mode inversion (the `<main>` area uses `bg-muted/40`, so the page ends up lighter than its cards). `<main>` must be plain `bg-background`.

### Tokens (OKLCH, all measured)

Ratios below come from `docs/design/contrast.mjs` (dependency-free, run `node docs/design/contrast.mjs`; it exits 1 if a required pair fails). Hex values are the sRGB the browser renders, for designers and screenshots.

| Token | Light | Dark | Used for |
|---|---|---|---|
| `--background` | `oklch(0.985 0.003 200)` `#f8fbfb` | `oklch(0.16 0.008 200)` `#090e0f` | page surface |
| `--foreground` | `oklch(0.21 0.015 200)` `#101a1b` | `oklch(0.96 0.004 200)` `#eff3f3` | body text |
| `--card` / `--card-foreground` | `oklch(1 0 0)` / foreground | `oklch(0.20 0.010 200)` `#111718` / foreground | cards, tables, the timer bar |
| `--popover` / `--popover-foreground` | `oklch(1 0 0)` / foreground | `oklch(0.235 0.012 200)` / foreground | menus, dialogs, tooltips |
| `--primary` | `oklch(0.50 0.105 195)` `#007576` | `oklch(0.76 0.11 195)` `#47c7c7` | primary buttons, links, active indicator |
| `--primary-foreground` | `oklch(0.99 0.003 195)` | `oklch(0.16 0.025 200)` | label on primary |
| `--secondary` / `-foreground` | `oklch(0.955 0.006 200)` / `oklch(0.27 0.02 200)` | `oklch(0.27 0.012 200)` / foreground | secondary buttons |
| `--muted` | `oklch(0.955 0.006 200)` `#ecf1f2` | `oklch(0.25 0.012 200)` | table header fill, skeletons, chips |
| `--muted-foreground` | `oklch(0.49 0.02 200)` `#546465` | `oklch(0.74 0.018 200)` `#9eaeaf` | secondary text, placeholders |
| `--accent` / `-foreground` | `oklch(0.945 0.03 195)` / `oklch(0.33 0.075 195)` | `oklch(0.30 0.04 195)` / `oklch(0.96 0.02 195)` | row hover, menu item highlight, selected |
| `--destructive` | `oklch(0.53 0.21 27)` `#c90f1a` | `oklch(0.72 0.17 22)` `#fd7273` | error text and delete actions |
| `--destructive-foreground` (new) | `oklch(0.99 0 0)` | `oklch(0.16 0.02 22)` | label on a solid destructive button |
| `--success` (new) | `oklch(0.46 0.12 150)` | `oklch(0.76 0.14 150)` | saved, billable, paid |
| `--warning` (new) | `oklch(0.50 0.12 70)` | `oklch(0.80 0.13 80)` | needs attention |
| `--info` (new) | `oklch(0.48 0.14 255)` | `oklch(0.76 0.11 255)` | neutral notices |
| `--border` | `oklch(0.915 0.006 200)` | `oklch(0.30 0.010 200)` | decorative dividers |
| `--input` | `oklch(0.62 0.015 200)` `#7c898a` | `oklch(0.56 0.018 200)` `#697879` | control borders |
| `--ring` | `oklch(0.56 0.115 195)` `#008889` | `oklch(0.74 0.10 195)` `#50bfbe` | focus ring |
| `--sidebar` / `-foreground` | `oklch(0.965 0.005 200)` / `oklch(0.27 0.02 200)` | `oklch(0.18 0.009 200)` / foreground | navigation |
| `--sidebar-accent` / `-foreground` | `oklch(0.93 0.035 195)` / `oklch(0.30 0.075 195)` | `oklch(0.28 0.035 195)` / `oklch(0.96 0.02 195)` | active nav item |
| `--sidebar-primary`, `--sidebar-border`, `--sidebar-ring` | primary, `oklch(0.905 0.006 200)`, ring | primary, `oklch(0.28 0.010 200)`, ring | rest of the sidebar set |
| `--chart-1…5` | `oklch(0.56 0.115 195)` teal, `oklch(0.66 0.15 70)` amber, `oklch(0.52 0.17 290)` violet, `oklch(0.58 0.19 10)` rose, `oklch(0.54 0.14 255)` blue | the same hues at `L` 0.76 / 0.82 / 0.74 / 0.72 / 0.74 | categorical series (see below) |

Rules that keep the tokens honest:
- **Hover states are computed, not faded.** `bg-primary/80` changes the label contrast with whatever is behind it. Use `color-mix(in oklch, var(--primary), var(--foreground) 14%)` (measured as `primary-hover` in the script: label contrast 6.65 light, 11.56 dark).
- **Never put text on a tinted or alpha fill without measuring.** `bg-destructive/10 text-destructive` (the destructive button) must be run through the script with the actual composite before CLK-63 ships it.
- **Chart series are categorical, not a lightness ramp.** The chart tokens above are provisional starting hues; they are *not* contrast-measured because no chart exists yet. The first chart ticket (CLK-16 and later) must measure them, give each series a pattern or direct label (never color alone) and keep the 12 project colors in `src/lib/project-colors.ts` as the project palette. A project dot is always next to its name. CLK-16 measured the first two on `--card` (light / dark): `--chart-1` 4.28 / 8.82, `--chart-2` 3.20 / 10.01; non-billable bars are also striped. The Summary donut (CLK-395) gives a project slice the project's color, and client, user and tag slices `--chart-1…5`, then `--chart-1…3` at 55% mixed with `--foreground`; a slice with no value ("(No project)" and the like) is `--muted-foreground`, and the folded "Other" is `--muted-foreground` at 70% mixed with `--card`. Each color the donut picks itself is at least 3:1 on `--card` in both themes (`src/lib/reports/chart.test.ts`). Slices that share a color are told apart by hatching and by their legend numbers.
- **No raw hex or Tailwind palette classes (`bg-blue-500`) in components**, except project colors, which are user data.

### Contrast, measured

Every pair that carries meaning, measured with the script above. "Needs" is 4.5 for text and 3 for control borders, focus and the primary fill. Decorative dividers have no requirement.

#### Proposed light

| Pair | Tokens | Hex (fg / bg) | Ratio | Needs | Result |
|---|---|---|---|---|---|
| body text on page | `foreground` on `background` | #101a1b / #f8fbfb | 16.92 | 4.5 | pass |
| body text on card | `foreground` on `card` | #101a1b / #ffffff | 17.65 | 4.5 | pass |
| text in menus and dialogs | `popover-foreground` on `popover` | #101a1b / #ffffff | 17.65 | 4.5 | pass |
| label on a solid destructive button | `destructive-foreground` on `destructive` | #fcfcfc / #c90f1a | 5.72 | 4.5 | pass |
| secondary text on page | `muted-foreground` on `background` | #546465 / #f8fbfb | 5.95 | 4.5 | pass |
| secondary text on card | `muted-foreground` on `card` | #546465 / #ffffff | 6.20 | 4.5 | pass |
| secondary text on muted fill | `muted-foreground` on `muted` | #546465 / #ecf1f2 | 5.45 | 4.5 | pass |
| label on primary button | `primary-foreground` on `primary` | #fafcfc / #007576 | 5.38 | 4.5 | pass |
| label on primary button, hovered (color-mix, not an alpha fade) | `primary-foreground` on `primary-hover` | #fafcfc / #006566 | 6.65 | 4.5 | pass |
| label on secondary button | `secondary-foreground` on `secondary` | #1b292a / #ecf1f2 | 13.15 | 4.5 | pass |
| text on selected or hovered row | `accent-foreground` on `accent` | #004141 / #d7f4f3 | 9.91 | 4.5 | pass |
| link / primary-colored text on page | `primary` on `background` | #007576 / #f8fbfb | 5.30 | 4.5 | pass |
| link / primary-colored text on card | `primary` on `card` | #007576 / #ffffff | 5.53 | 4.5 | pass |
| error text on page | `destructive` on `background` | #c90f1a / #f8fbfb | 5.64 | 4.5 | pass |
| error text on card | `destructive` on `card` | #c90f1a / #ffffff | 5.89 | 4.5 | pass |
| success text on card | `success` on `card` | #0f6a31 / #ffffff | 6.74 | 4.5 | pass |
| warning text on card | `warning` on `card` | #8e5400 / #ffffff | 6.15 | 4.5 | pass |
| info text on card | `info` on `card` | #195daa / #ffffff | 6.60 | 4.5 | pass |
| sidebar item | `sidebar-foreground` on `sidebar` | #1b292a / #f0f4f5 | 13.54 | 4.5 | pass |
| active sidebar item | `sidebar-accent-foreground` on `sidebar-accent` | #003939 / #cef0ef | 10.57 | 4.5 | pass |
| control border on page | `input` on `background` | #7c898a / #f8fbfb | 3.47 | 3 | pass |
| control border on card | `input` on `card` | #7c898a / #ffffff | 3.62 | 3 | pass |
| focus ring on page | `ring` on `background` | #008889 / #f8fbfb | 4.10 | 3 | pass |
| focus ring on card | `ring` on `card` | #008889 / #ffffff | 4.28 | 3 | pass |
| focus ring on sidebar | `ring` on `sidebar` | #008889 / #f0f4f5 | 3.87 | 3 | pass |
| primary button fill vs card | `primary` on `card` | #007576 / #ffffff | 5.53 | 3 | pass |

Decorative only (no WCAG requirement): border vs card 1.28, sidebar-border vs card 1.32.

#### Proposed dark

| Pair | Tokens | Hex (fg / bg) | Ratio | Needs | Result |
|---|---|---|---|---|---|
| body text on page | `foreground` on `background` | #eff3f3 / #090e0f | 17.28 | 4.5 | pass |
| body text on card | `foreground` on `card` | #eff3f3 / #111718 | 16.10 | 4.5 | pass |
| text in menus and dialogs | `popover-foreground` on `popover` | #eff3f3 / #182020 | 14.81 | 4.5 | pass |
| label on a solid destructive button | `destructive-foreground` on `destructive` | #150a09 / #fd7273 | 7.28 | 4.5 | pass |
| secondary text on page | `muted-foreground` on `background` | #9eaeaf / #090e0f | 8.47 | 4.5 | pass |
| secondary text on card | `muted-foreground` on `card` | #9eaeaf / #111718 | 7.89 | 4.5 | pass |
| secondary text on muted fill | `muted-foreground` on `muted` | #9eaeaf / #1b2324 | 6.96 | 4.5 | pass |
| label on primary button | `primary-foreground` on `primary` | #011011 / #47c7c7 | 9.42 | 4.5 | pass |
| label on primary button, hovered (color-mix, not an alpha fade) | `primary-foreground` on `primary-hover` | #011011 / #5edada | 11.56 | 4.5 | pass |
| label on secondary button | `secondary-foreground` on `secondary` | #eff3f3 / #202829 | 13.37 | 4.5 | pass |
| text on selected or hovered row | `accent-foreground` on `accent` | #e3f6f6 / #113434 | 12.02 | 4.5 | pass |
| link / primary-colored text on page | `primary` on `background` | #47c7c7 / #090e0f | 9.45 | 4.5 | pass |
| link / primary-colored text on card | `primary` on `card` | #47c7c7 / #111718 | 8.80 | 4.5 | pass |
| error text on page | `destructive` on `background` | #fd7273 / #090e0f | 7.25 | 4.5 | pass |
| error text on card | `destructive` on `card` | #fd7273 / #111718 | 6.75 | 4.5 | pass |
| success text on card | `success` on `card` | #68ca80 / #111718 | 8.88 | 4.5 | pass |
| warning text on card | `warning` on `card` | #e9b452 / #111718 | 9.55 | 4.5 | pass |
| info text on card | `info` on `card` | #81b4f6 / #111718 | 8.42 | 4.5 | pass |
| sidebar item | `sidebar-foreground` on `sidebar` | #eff3f3 / #0d1313 | 16.73 | 4.5 | pass |
| active sidebar item | `sidebar-accent-foreground` on `sidebar-accent` | #e3f6f6 / #112e2e | 12.91 | 4.5 | pass |
| control border on page | `input` on `background` | #697879 / #090e0f | 4.20 | 3 | pass |
| control border on card | `input` on `card` | #697879 / #111718 | 3.91 | 3 | pass |
| focus ring on page | `ring` on `background` | #50bfbe / #090e0f | 8.76 | 3 | pass |
| focus ring on card | `ring` on `card` | #50bfbe / #111718 | 8.17 | 3 | pass |
| focus ring on sidebar | `ring` on `sidebar` | #50bfbe / #0d1313 | 8.49 | 3 | pass |
| primary button fill vs card | `primary` on `card` | #47c7c7 / #111718 | 8.80 | 3 | pass |

Decorative only (no WCAG requirement): border vs card 1.33, sidebar-border vs card 1.24.


Today's values, for comparison (`node docs/design/contrast.mjs now`). Four fail: muted text on a muted fill in light (4.34), light `--input` on both surfaces (1.26), dark `--input` on the card (2.97). The focus ring drawn at 50% alpha, as `ring-ring/50` does today, measures 1.55:1 on the light page.

<details><summary>Current values and results</summary>

#### Current light

| Pair | Tokens | Hex (fg / bg) | Ratio | Needs | Result |
|---|---|---|---|---|---|
| body text on page | `foreground` on `background` | #0a0a0a / #ffffff | 19.79 | 4.5 | pass |
| body text on card | `foreground` on `card` | #0a0a0a / #ffffff | 19.79 | 4.5 | pass |
| secondary text on page | `muted-foreground` on `background` | #737373 / #ffffff | 4.73 | 4.5 | pass |
| secondary text on card | `muted-foreground` on `card` | #737373 / #ffffff | 4.73 | 4.5 | pass |
| secondary text on muted fill | `muted-foreground` on `muted` | #737373 / #f5f5f5 | 4.34 | 4.5 | FAIL |
| label on primary button | `primary-foreground` on `primary` | #fafafa / #007c7c | 4.84 | 4.5 | pass |
| link / primary-colored text on page | `primary` on `background` | #007c7c / #ffffff | 5.05 | 4.5 | pass |
| link / primary-colored text on card | `primary` on `card` | #007c7c / #ffffff | 5.05 | 4.5 | pass |
| error text on page | `destructive` on `background` | #e7000b / #ffffff | 4.76 | 4.5 | pass |
| error text on card | `destructive` on `card` | #e7000b / #ffffff | 4.76 | 4.5 | pass |
| active sidebar item | `sidebar-accent-foreground` on `sidebar-accent` | #004747 / #d8f5f5 | 9.25 | 4.5 | pass |
| control border on page | `input` on `background` | #e5e5e5 / #ffffff | 1.26 | 3 | FAIL |
| control border on card | `input` on `card` | #e5e5e5 / #ffffff | 1.26 | 3 | FAIL |
| focus ring on page | `ring` on `background` | #1d9999 / #ffffff | 3.48 | 3 | pass |
| focus ring on card | `ring` on `card` | #1d9999 / #ffffff | 3.48 | 3 | pass |
| focus ring on sidebar | `ring` on `sidebar` | #1d9999 / #fafafa | 3.33 | 3 | pass |
| primary button fill vs card | `primary` on `card` | #007c7c / #ffffff | 5.05 | 3 | pass |

Decorative only (no WCAG requirement): border vs card 1.26.

#### Current dark

| Pair | Tokens | Hex (fg / bg) | Ratio | Needs | Result |
|---|---|---|---|---|---|
| body text on page | `foreground` on `background` | #f1f6f6 / #0a1111 | 17.53 | 4.5 | pass |
| body text on card | `foreground` on `card` | #f1f6f6 / #121a1a | 16.22 | 4.5 | pass |
| secondary text on page | `muted-foreground` on `background` | #9dafb0 / #0a1111 | 8.34 | 4.5 | pass |
| secondary text on card | `muted-foreground` on `card` | #9dafb0 / #121a1a | 7.72 | 4.5 | pass |
| secondary text on muted fill | `muted-foreground` on `muted` | #9dafb0 / #1f2929 | 6.55 | 4.5 | pass |
| label on primary button | `primary-foreground` on `primary` | #011011 / #47c7c7 | 9.42 | 4.5 | pass |
| link / primary-colored text on page | `primary` on `background` | #47c7c7 / #0a1111 | 9.30 | 4.5 | pass |
| link / primary-colored text on card | `primary` on `card` | #47c7c7 / #121a1a | 8.61 | 4.5 | pass |
| error text on page | `destructive` on `background` | #ff6e70 / #0a1111 | 7.01 | 4.5 | pass |
| error text on card | `destructive` on `card` | #ff6e70 / #121a1a | 6.49 | 4.5 | pass |
| active sidebar item | `sidebar-accent-foreground` on `sidebar-accent` | #e3f6f6 / #113434 | 12.02 | 4.5 | pass |
| control border on page | `input` on `background` | #566768 / #0a1111 | 3.21 | 3 | pass |
| control border on card | `input` on `card` | #566768 / #121a1a | 2.97 | 3 | FAIL |
| focus ring on page | `ring` on `background` | #41b2b2 / #0a1111 | 7.46 | 3 | pass |
| focus ring on card | `ring` on `card` | #41b2b2 / #121a1a | 6.91 | 3 | pass |
| focus ring on sidebar | `ring` on `sidebar` | #41b2b2 / #0d1516 | 7.20 | 3 | pass |
| primary button fill vs card | `primary` on `card` | #47c7c7 / #121a1a | 8.61 | 3 | pass |

Decorative only (no WCAG requirement): border vs card 3.24.

light: ring/50 on background = 1.55
dark: ring/50 on background = 4.23
</details>

### Applying it to `globals.css`

Replace the `:root` and `.dark` blocks with the table's values (same token names). Add to `@theme inline`: `--color-success`, `--color-warning`, `--color-info`, `--color-destructive-foreground` (each `var(--success)` etc.). Set `--radius: 0.5rem`. Add the shadow and motion variables from sections 5 and 6. Keep `@custom-variant dark` and the base layer unchanged. `--font-sans` stays the system stack.

## 3. Typography

**Font: the system UI stack** (already `--font-sans`). Rejected: Inter or Geist. A web font adds a dependency (the sprint rules want each package justified), a network or build-time fetch, and a font swap that risks layout shift, which we have ruled out. Primer and Linear both read well at our sizes in system-like type. Revisit only if the owner asks for a distinctive wordmark.

**Numbers use `font-variant-numeric: tabular-nums`** (`tabular-nums` in Tailwind) on every duration, total and time range, so digits don't jitter while the timer runs. Rejected: the monospace bold used today; tabular figures in the normal face look calmer and match the rest of the text.

Base size is **14px** (`text-sm`): a data tool, not a reading surface. Prose (help text, empty-state sentences) uses 14px with `leading-6`.

| Role | Size / line-height | Weight | Tailwind | Used for |
|---|---|---|---|---|
| Page title | 24 / 32 | 600 | `text-2xl font-semibold tracking-tight` | one per page |
| Section title | 16 / 24 | 600 | `text-base font-semibold` | card and dialog titles |
| Body | 14 / 20 | 400 | `text-sm` | everything by default |
| Body strong | 14 / 20 | 500 | `text-sm font-medium` | row primary text, labels, button text |
| Meta | 12 / 16 | 400 | `text-xs text-muted-foreground` | times, counts, helper text |
| Table header | 12 / 16 | 500 | `text-xs font-medium text-muted-foreground` | **sentence case**, not uppercase |
| Timer / total | 20 / 28 (timer), 14 / 20 (row) | 600 | `text-xl font-semibold tabular-nums` | running timer, day and week totals |

Rejected: small uppercase tracking-wide labels for table headers and filter labels (today). They read as shouting and are harder to scan. One uppercase use remains acceptable: the sidebar group labels (`Analyze`, `Manage`), at 12px with 0.04em tracking.

Rules: minimum text size 12px; at most two weights per view (400 and 500/600); sentence case everywhere; truncate with an ellipsis and a `title` or tooltip, never wrap a table cell mid-word; lines of prose max 65ch.

## 4. Spacing, layout and density

**4px base, Tailwind steps.** Allowed gaps and paddings: 4, 8, 12, 16, 24, 32, 48, 64 (`1, 2, 3, 4, 6, 8, 12, 16`). Odd values (5, 7, 10px) are a smell.

| Thing | Value |
|---|---|
| Page padding | 24px desktop, 16px below 768px |
| Content width | fluid up to `max-w-6xl` (72rem, 1152px), centered; the sidebar is 224px. Today content stretches without a limit on wide screens |
| Between page sections | 24px (`gap-6`) |
| Card padding | 16px, 20px when it holds a form |
| Form: label to field, field to field | 6px, 16px |
| Table / list row height | 44px (comfortable); 36px for dense sub-lists only |
| Control height | `sm` 32px (inside tables), `default` 36px, `lg` 40px (the Start/Stop button and page actions) |
| Minimum target | 24×24px (WCAG 2.5.8), 32px for icon buttons (`size-8`) |

Density: **comfortable by default.** Rejected: a compact density toggle (more states for every screen, no customer has asked). Today's `default` button is 32px with 0.8rem small text; the new `default` is 36px at 14px so a primary action doesn't look smaller than the field next to it.

Layout skeleton (unchanged structure, restyled): top bar (56px) with logo, workspace name and account menu; left sidebar (224px) with the three nav groups; main with the page title row (title left, primary action right) then content. Below 768px the sidebar becomes the existing sheet.

## 5. Radius and elevation

`--radius: 0.5rem` (8px). Today it is 0.625rem (10px). With the existing multipliers the steps are `sm` 4.8, `md` 6.4, `lg` 8, `xl` 11.2, `2xl` 14.4.
- Controls (buttons, inputs, selects, chips): `rounded-md` (6.4px).
- Cards and tables: `rounded-lg` (8px). Dialogs and sheets: `rounded-xl` (11px). Badges and avatars: `rounded-full`.

Rejected: sharper 4px (Geist-like), which is cold for an all-day tool, and 12px or more (Toggl-like), which wastes space and fights our density.

Elevation, two ways to read depth, per theme:

| Level | Light | Dark | Used for |
|---|---|---|---|
| 0 flat | `background`, no border | `background` | page |
| 1 card | white `card`, 1px `--border`, `shadow-xs` = `0 1px 2px oklch(0 0 0 / 0.05)` | lighter `card`, 1px `--border`, no shadow | cards, tables, the timer bar |
| 2 floating | `popover`, 1px `--border`, `0 4px 12px oklch(0 0 0 / 0.10)` | lighter `popover`, 1px `--border` | menus, popovers, tooltips |
| 3 modal | `popover`, `0 16px 40px oklch(0 0 0 / 0.18)` over a `oklch(0 0 0 / 0.5)` overlay | lighter `popover`, `oklch(0 0 0 / 0.6)` overlay | dialogs, sheets |

Dark mode relies on lightness steps because shadows disappear on dark surfaces. Define the shadows as `--shadow-xs|md|lg` in `@theme inline` so components use `shadow-xs` etc.

## 6. Motion

Motion explains a change; it is never decoration, and nothing blocks input.

| Token | Value | Used for |
|---|---|---|
| `--duration-fast` | 100ms | hover, press, color changes |
| `--duration-base` | 150ms | focus ring, toggles, tab and row highlight |
| `--duration-slow` | 250ms | menus and popovers (200), dialogs and sheets |
| `--ease-out` | `cubic-bezier(0.2, 0, 0, 1)` | entering |
| `--ease-in` | `cubic-bezier(0.4, 0, 1, 1)` | leaving, 20% faster than entering |

- Animate only `opacity`, `transform`, `background-color`, `border-color`, `box-shadow`. Never width, height or margin (layout shift).
- The running timer's digits change without animation. A running state is shown by the Stop button and a small static dot, not a pulsing animation.
- **`prefers-reduced-motion: reduce`** turns every transition and animation off except opacity fades of 100ms or less. This is a global rule in `globals.css`, not per component. Skeleton shimmer is replaced by a static muted block.

## 7. Components: what to change in the shadcn primitives

The primitives live in `src/components/ui/`. CLK-63 changes them once, so CLK-64 and CLK-65 inherit the result:
- **Focus**: a solid 2px ring (`ring-2 ring-ring ring-offset-2 ring-offset-background`), not `ring-3 ring-ring/50`, on `:focus-visible` only. Applies to buttons, inputs, selects, links, table row actions, menu items.
- **Buttons**: default 36px; `outline` uses `border-input`; hover is the computed mix, not `/80`; `destructive` is a solid destructive fill with white label for the confirm step of a delete and a text-only destructive for the trigger; `link` underlines on hover and focus.
- **Inputs and selects**: `border-input`, 36px, placeholder in `muted-foreground`, the same ring. Native `<select>` stays (it is accessible and works with the existing e2e); style the closed state to match inputs.
- **Table**: header row `bg-muted/50` with sentence-case 12px labels, 44px rows, `--border` rules, row hover `bg-accent/50`, right-aligned numeric columns, sticky header when the page scrolls.
- **Empty and error blocks** become one shared component (section 8), replacing the dashed boxes.
- **Badges** (`Owner`, `Billable`): 12px, `rounded-full`, a tinted fill from `muted` or `success`, text measured at 4.5:1.
- **Icons**: lucide only, 16px in controls and 20px in the nav, always `aria-hidden` next to a visible label; an icon-only button has an `aria-label` and a tooltip.

## 8. States every screen handles

Each screen spec lists these explicitly. "No layout shift" applies to all.

| State | Look | Behavior and copy |
|---|---|---|
| **Empty** | Centered in the content area, 48px of space above: a one-line title (`text-base font-medium`), one sentence of help (`muted-foreground`), and one primary button. No dashed box, no illustration, no emoji. | Say what it is and the first step: "No projects yet. Create one to track time against." Never internal or roadmap talk ("Coming in a later ticket"); an unbuilt page is hidden from the nav, or says "Reports are on the way." |
| **Loading** | Skeleton rows or blocks of the final height in `muted` (static under reduced motion). Buttons that have started an action show a spinner, keep their width, and set `aria-busy`. Route-level `loading.tsx` per section. | Show a skeleton only if loading takes more than 200ms. Never replace content with a spinner that moves the layout. |
| **Error** | *Field*: `text-destructive` 12px message under the field, `aria-invalid`, `aria-describedby`, destructive border. *Form/page*: a bordered alert block with an icon, plain-language message and a "Try again" action. *Transient*: toast. | Say what happened and what to do: "Couldn't save the entry. Check your connection and try again." Don't blame the user; never show raw error codes. Keep the user's input. |
| **Disabled** | 50% opacity, `cursor-not-allowed`, `aria-disabled` or `disabled`; not focusable when natively disabled. Exempt from contrast, which is why disabled is never the only way to say "you can't". | If the reason isn't obvious, say it next to the control ("Only owners can invite members"). Don't disable a submit button to signal invalid input; show the inline error on submit instead. |
| **Focus** | Solid 2px `--ring` with a 2px offset, visible on every interactive element, never removed (`outline-none` only with a replacement ring). Ring and fill each ≥ 3:1 against the surface. | Logical tab order matches reading order; dialogs trap focus and return it; Esc closes popovers and dialogs; Enter submits the focused form. |
| **Hover / active** | Hover: a computed fill change. Active: `translate-y-px` (existing). Selected row or nav item: `accent`. | Hover is a convenience, never the only way to reveal an action (row actions stay visible at low emphasis). |
| **Running timer** | The button reads "Stop" in the primary style, with a static dot and the elapsed time in `tabular-nums`. | Same behavior as today; only the look changes. |

## 9. Responsive and accessibility rules

- **Content width is not viewport width.** With the 224px sidebar the content column is about 500px at 768 and 750px at 1024. Multi-column rows, bars and filter bars therefore switch on `lg:` or on an `@container`, never on `sm:` or `md:`; free-text inputs keep at least 240px or take their own row. Details and thresholds: [`tracker.md`](tracker.md) section 1.
- Design at **1440×800 first**, then verify 768 and 375 wide. Breakpoints are Tailwind's defaults. Below 768 the sidebar is a sheet; tables scroll horizontally inside their card rather than breaking the layout; the timer bar wraps (already `basis-full` on small screens).
- **WCAG 2.2 AA**: 4.5:1 text, 3:1 control borders and focus (the measured table above); visible focus; targets ≥ 24px; no information by color alone (project color + name, error icon + text); label every control (`<label>` or `aria-label`); `aria-live="polite"` for toasts and saved confirmations; headings in order, one `h1` per page.
- **Themes**: the user choice (system, light, dark) stays as it is. Every redesign ticket shows both themes.
- **Copy**: sentence case; buttons are verbs ("Create project", "Invite"); plural-aware counts; durations as `h:mm:ss`. No Clockify words, no internal ticket language in the UI.

## 10. Screen groups for the redesign tickets

Order, and why. Each group is one ticket with disjoint `touches` so groups can run in parallel after the first.

| # | Group | Ticket | Screens and files | Why this order |
|---|---|---|---|---|
| 1 | **Foundations, shell and tracker** | CLK-63 (exists) | `globals.css` tokens, `src/components/ui/*`, `src/components/shell/*` (including the placeholder page), `src/components/tracker/*`, `/tracker` | It owns the tokens and the primitives every other group inherits, and it is the screen customers use all day (Nomad Dev runs the timer across 3-4 clients daily), so it proves the system under real use. Must land first. |
| 2 | **Catalog and team** | CLK-64 (exists) | `/clients`, `/projects`, `/tags`, `/team`, plus `/settings` (see below) | One repeated pattern (page header with action, filter bar, table, inline add or dialog, empty state), designed once. The most-used screens after the tracker (Brightline and Kestrel manage projects, clients and the team). Starts when group 1's token PR is in `dev`. |
| 3 | **Auth, onboarding and profile** | CLK-65 (exists) | `/login`, `/signup`, `/profile`, plus `/welcome` and `/invite/[token]` (see below) | Small and independent, and seen once per customer, so it goes last. It can run in parallel with group 2 because the `touches` don't overlap. |
| 4 | **Reports and Calendar** | no redesign ticket | `/reports`, `/calendar` | Both are placeholders today. Redesigning what isn't built wastes effort; the feature tickets (CLK-15, CLK-16, CLK-26) build them directly against this direction, and the first chart ticket measures the chart tokens (section 2). |

Screen specs: group 1 [`tracker.md`](tracker.md), group 2 [`catalog-and-team.md`](catalog-and-team.md), group 3 [`auth-profile.md`](auth-profile.md).

Three things the orchestrator or PM should settle when starting the tickets:
1. **Dependency.** CLK-63, 64 and 65 all say `depends_on: [CLK-62]`, but groups 2 and 3 can't look right until group 1's tokens are merged. Either add `depends_on: [CLK-63]` to CLK-64 and CLK-65, or have CLK-63 land the `globals.css` and `ui/` change as its first PR.
2. **Touch lists have gaps.** `/settings` (`src/app/(app)/settings`) is in no ticket; it is a form on a card and fits CLK-64. `/welcome` and `/invite/[token]` use the same centered-card layout as the auth pages and fit CLK-65. Without this they keep the old look.
3. **Screenshots.** The per-ticket before shots can be taken from [`before/`](before/) (same viewport, same persona-style data) so reviewers compare like with like; `docs/pr-shots/CLK-NN/` still holds each ticket's after shots.

## 11. How a redesign ticket uses this

1. Read this file and the group's before screenshots.
2. The designer writes `docs/design/<group>.md` for the group (layout, components, states, copy) before the builder starts, and reviews the PR with `DESIGN OK` or bullets in the ticket log.
3. The builder applies tokens and states exactly as written, changes no behavior, and keeps selectors stable (a changed label text means a changed e2e selector, which the PR must explain).
4. Contrast is re-measured with `docs/design/contrast.mjs` for any color the ticket adds.

## 12. Open questions for the orchestrator

- **Approve this direction** (the owner delegated the decision). The two choices most worth a second look: *system font instead of a web font*, and *one border split into decorative and control borders*.
- **Wordmark and logo** are out of scope here (the existing mark stays).
- **Density toggle, a compact mode** and **a second accent color** are deliberately not included; both can be a later ticket.
