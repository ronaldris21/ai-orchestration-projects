# CLK-64 contrast, measured

Method as `docs/design/direction.md`: OKLCH tokens from `src/app/globals.css` to linear sRGB to WCAG 2.x luminance, translucent fills composited over their backdrop. Text needs 4.5, borders and focus need 3. `pnpm test:unit` (`src/lib/theme-contrast.test.ts`) keeps the token pairs green.

| Pair | Needs | Light | Dark |
|---|---|---|---|
| Owner badge: primary-foreground on primary | 4.5 | 5.38 pass | 9.42 pass |
| Admin badge: accent-foreground on accent | 4.5 | 9.91 pass | 12.02 pass |
| Member badge and Archived: muted-foreground on muted | 4.5 | 5.45 pass | 6.96 pass |
| Header labels: muted-foreground on muted/50 over card | 4.5 | 5.83 pass | 7.40 pass |
| Row hover: muted-foreground on accent/50 over card | 4.5 | 5.77 pass | 6.72 pass |
| Row hover: foreground on accent/50 over card | 4.5 | 16.42 pass | 13.72 pass |
| Error text on card: destructive on card | 4.5 | 5.89 pass | 6.75 pass |
| Role updated: success on card | 4.5 | 6.74 pass | 8.88 pass |
| Remove / Revoke text: destructive on card | 4.5 | 5.89 pass | 6.75 pass |
| Confirm button: destructive-foreground on destructive | 4.5 | 5.72 pass | 7.28 pass |
| Page note: muted-foreground on background | 4.5 | 5.95 pass | 8.47 pass |
| Settings nav: accent-foreground on accent | 4.5 | 9.91 pass | 12.02 pass |
| Control border on card: input on card | 3 | 3.62 pass | 3.91 pass |
| Control border on dialog: input on popover | 3 | 3.62 pass | 3.60 pass |
| Focus ring on card: ring on card | 3 | 4.28 pass | 8.17 pass |
| Focus ring on page: ring on background | 3 | 4.10 pass | 8.76 pass |
| Focus ring on dialog: ring on popover | 3 | 4.28 pass | 7.51 pass |
| Selected swatch ring: foreground on popover | 3 | 17.65 pass | 14.81 pass |

## Swatch check ink on its colour

`PROJECT_COLOR_INK` (`src/lib/project-colors.ts`), asserted at 4.5:1 or better and as the stronger of white and near-black by `src/lib/project-colors.test.ts`:

| Colour | Ink | Ratio |
|---|---|---|
| Blue #2563eb | white | 5.17 |
| Cyan #0891b2 | near-black | 5.23 |
| Teal #0d9488 | near-black | 5.15 |
| Green #16a34a | near-black | 5.85 |
| Lime #65a30d | near-black | 6.24 |
| Amber #ca8a04 | near-black | 6.56 |
| Orange #ea580c | near-black | 5.41 |
| Red #dc2626 | white | 4.83 |
| Pink #db2777 | white | 4.60 |
| Purple #9333ea | white | 5.38 |
| Indigo #4f46e5 | white | 6.29 |
| Slate #475569 | white | 7.58 |

Project colours are user data, so the 3:1 rule for the dot against the card does not apply (amber is 2.94 on white, slate 2.38 on the dark card). The dot always sits next to the project name, and the swatch picker names the chosen colour in text.
