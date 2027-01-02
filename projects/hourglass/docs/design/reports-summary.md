# Screen spec: Reports → Summary (states, skeleton, small screens)

Ticket CLK-206. Applies [`direction.md`](direction.md) to the Summary report that CLK-15 built. Layout, data and behavior stay as they are; this spec covers the states the report doesn't draw yet and the places where it shifts or looks ragged. Charts are CLK-16, the Detailed tab is CLK-21, and both build on this frame. Evidence: [`gap-audit-2026-12-10.md`](gap-audit-2026-12-10.md) gap 2, shots `docs/screenshots/audit-2026-12-10/reports-summary-*` and `loading-reports-light-desktop.png`.

## 1. What is wrong today (dev @ 8116659)

1. **No feedback while the report reloads.** Changing a preset, a date or a grouping runs `router.replace` in a transition. `SummaryFilters` sets `aria-busy` on the form and draws nothing, so the old totals and rows stay fully visible until the server answers. Over a slow connection the control looks broken.
2. **The loading skeleton is the wrong shape.** Navigating to Reports shows the generic `(app)/loading.tsx` (a title bar and one 208px block). The real page has a title, a 40px tab row, a 62px filter row, an 80px totals card and a table, so everything moves when it arrives (direction §1.7, §8).
3. **The filter bar wraps raggedly at 375.** Five fields in a `flex-wrap` row land two by two, and "Then by" ends up alone on the third row at a different width from the others (`reports-summary-light-mobile.png`).
4. **Percentages don't line up.** `formatPercent` drops a trailing ".0" ("20%" next to "17.9%"), so the column's digits are ragged despite `tabular-nums`.
5. **The empty state has no action** (direction §8: one primary action).

## 2. Layout (unchanged, for reference)

`PageContainer` → `PageHeader` "Reports" → `ReportTabs` (Summary and Weekly; Detailed joins in CLK-21) → filter form → totals card (`dl`) → table card, with the export button in its header (CLK-391; on Detailed and Weekly too) → the muted note "A running timer isn't included until you stop it."

## 3. Filter bar

| width | layout |
|---|---|
| below `lg:` (1024px viewport) | CSS grid, two equal columns, 16px gaps: **Date range** spans both columns; **From \| To**; **Group by \| Then by**. Every control fills its cell (`w-full`); the date inputs drop `w-40` here. |
| `lg:` and up | One row as today (`flex flex-wrap items-end gap-4`), date inputs `w-40`. |

Labels 14/500 above each control, 6px label gap (as today). The inline range error stays under the bar, 12px `text-destructive`, `role="alert"`.

## 4. States

| State | Look | Behavior and copy |
|---|---|---|
| **Route loading** | A `loading.tsx` for the Reports segment that draws, at final heights: the title row (40px), the tab row (40px, one 64px tab block), the filter row (five 36px controls with 16px label blocks; the two-column grid below `lg`), the totals card (80px with two 28px value blocks), and the table card (header 44px plus 6 rows of 44px). Uses `PageSkeleton`, `Skeleton` and `SkeletonRegion` from CLK-116, label "Loading report". | Reports and its tabs no longer fall back to the generic skeleton. When the reveal happens, no element above the table moves (§7 AC). Static under reduced motion (global rule). |
| **Updating** (any filter change) | After **200ms** with the transition still pending: the totals card and the table card go to `opacity-60` (transition `--duration-base`), and a 16px spinner (the CLK-116 `LoaderCircle` spinner) with the meta text "Updating…" (12px `muted-foreground`) appears at the end of the filter row, or under it below `lg`. The space for it is reserved, so nothing shifts. The controls stay enabled. | The results region (totals + table) carries `aria-busy="true"` while pending. A `role="status"` `aria-live="polite"` sr-only text says "Updating report" once. When the new report arrives, opacity returns to 1. Below 200ms nothing is drawn (no flash). The pending flag lives in `SummaryFilters` today; lift it into a small client provider around filters and results (for example `data-pending` on the results wrapper). |
| **Empty range** | `EmptyState bordered` as today, title "No time tracked in this range", the sentence "Pick another date range, or track time in the Time tracker." plus one action: **outline** button "Open Time tracker" → `/tracker`. The totals card stays, showing 0:00:00. | `data-testid="summary-empty"` stays. |
| **Error** (the server refuses the options) | Today the page throws to the error boundary. Unchanged here: `parseSummaryParams` already falls back on invalid input, so a refusal is a server fault, and CLK-207 designs that page. | none |
| **Focus** | Selects, date inputs, tab and the expand buttons already use the solid ring. Unchanged. | Tab order: tab → Date range → From → To → Group by → Then by → expand buttons in row order. |

## 5. Table details

- `% of total` always has one decimal: "20.0%", "5.5%", "0.0%" for an empty total. `formatPercent` changes, and so does its unit test. The one e2e text check that reads a percentage (`reports.spec.ts:92`, "59.9%") already has a decimal and doesn't change. The PR says so.
- Everything else as built: sentence-case 12px header, 44px rows, right-aligned `tabular-nums`, project dot before the name, italic "(No project)", expanded child rows on `muted/30` at 36px (direction §4: dense sub-lists).

## 6. Copy

| Where | Text |
|---|---|
| Updating, visible | Updating… |
| Updating, screen reader | Updating report |
| Skeleton label | Loading report |
| Empty sentence | Pick another date range, or track time in the Time tracker. |
| Empty action | Open Time tracker |

## 7. Acceptance criteria (CLK-206)

- [ ] Navigating from `/tracker` to Reports with the RSC response held (`page.route` delay, as in `docs/screenshots/audit-2026-12-10/capture.mjs`) shows the Reports skeleton of section 4, not the generic one. Screenshot at 1440 and 375, light and dark.
- [ ] No layout shift on reveal: the bounding boxes of the title, the tab row, the filter row and the totals card are the same (±1px) in the skeleton and the loaded page at 1440 and 375 (e2e or visual assertion).
- [ ] With the server response delayed by 1 s, changing the preset dims the totals and table to 60% opacity and shows "Updating…" with the spinner after 200ms. Both clear when the report arrives. Nothing shifts. `aria-busy` is on the results region, not the form. With a response under 200ms, no dimming is visible.
- [ ] At 375 and 768 the filter bar is the two-column grid of section 3: Date range full width, From | To, Group by | Then by, every control filling its cell. At 1440 it is one row as today.
- [ ] `% of total` always shows one decimal; the unit test for `formatPercent` covers 0, 100 and a value that rounds to a whole number.
- [ ] The empty range shows the "Open Time tracker" outline button, linking to `/tracker`; `summary-empty` is unchanged.
- [ ] Visual baselines added to `tests/e2e/visual/screens.spec.ts`: summary with data, summary with one group expanded, empty range. Light and dark at 1440, and with data at 375.
- [ ] Contrast: no new color pairs. The spinner and "Updating…" use `muted-foreground` on `background` (5.95 light, 8.47 dark per direction §2); `opacity-60` applies only to content marked as pending.
- [ ] Existing `tests/e2e/reports.spec.ts` passes unchanged.

## 8. Alternatives rejected

- **Disable the filter controls while the report updates**: it blocks a second quick change (From, then To), which `useSummaryNavigation` supports on purpose. Rejected.
- **Swap the table for the skeleton while updating**: it moves the layout and hides the numbers the user is comparing against. Rejected for dimming in place.
- **A top-of-page progress bar**: on a 1440 screen it sits far from the control the user just changed, and none of our other screens uses one. Rejected.
- **Hide the one-tab tab bar until Detailed exists**: it would shift the page down 40px the day CLK-21 lands, and the tab tells the user which report they are reading. Kept.
- **Strip trailing ".0" (today)**: shorter, but the column stops aligning. Rejected.
