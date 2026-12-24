# Measured, all captured within 8 minutes on a quiet machine (2026-12-24 10:00 to 10:06 UTC)

| | v0-baseline | control | a-frontend-design | b-impeccable | c-library | d-critic |
|---|---|---|---|---|---|---|
| axe serious or critical rules (1 = shell account menu, out of scope) | 1 | 1 | 1 | 1 | 1 | 1 |
| contrast failures | 0 | 0 | 0 | 0 | 0 | 0 |
| targets under 24 px (desktop, phone) | 0, 0 | 0, 0 | 0, 0 | 0, 0 | 0, 0 | 0, 0 |
| blocks at their exact time (2 px) | 236 of 236 | 310 of 310 | 310 of 310 | 310 of 310 | 310 of 310 | 304 of 304 |
| flows completed | 1 of 5 | 5 of 5 | 5 of 5 | 5 of 5 | 5 of 5 | 5 of 5 |
| layout shift | 0 | 0 | 0 | 0 | 0 | 0 |
| picker opens in ms | not available | 48 | 49.8 | 48 | 48.1 | 48.2 |
| keyboard flow, Tab presses | not available | 18 | 17 | 20 | 17 | 18 |
| screen used by calendar, % | 60.7 | 74.7 | 73.1 | 74.7 | 73.5 | 73.1 |
| spacing on the 4 px grid | 123 of 278 | 210 of 210 | 189 of 319 | 235 of 235 | 142 of 289 | 207 of 208 |
| font sizes | 5 | 4 | 5 | 4 | 4 | 4 |
| first-load JS, KB gzip | 268.4 | 276.4 | 284.6 | 277.3 | 302.1 | 277.3 |
| new runtime dependencies | none | none | none | none | react-day-picker | none |
| entry texts cut, normal week | 23 of 53 | 8 of 38 | 5 of 36 | 8 of 35 | 15 of 42 | 8 of 40 |
| entry texts cut, busy week | 38 of 83 | 13 of 72 | 19 of 82 | 23 of 76 | 20 of 73 | 16 of 70 |

## Very short entries beside others (checked on screenshots, not seen by any builder or judge)
Cases: 5 min then a 175 min entry; 5 min, a gap, then 30 min; a 180 min entry beside three 5 min ones; 5 min, a gap, then 45 min.
- control: the 30 min entry disappears into a "2 entries" box. The rest is right.
- a-frontend-design: the 175 min entry AND the 30 min entry disappear into "2 entries" boxes; in the last case, the short entry is half covered. In the busy week, two more short entries are cut in half.
- b-impeccable: three 5 min entries lie on top of each other, only the last is readable; the 30 min entry is partly covered.
- c-library: the 30 min entry disappears into "2 entries 0:35:00". The rest is right.
- d-critic: the 30 min entry is called one of "2 short entries"; three 5 min entries lie on top of each other.
- v0-baseline: shows them all, but as invented overlaps in narrow lanes.
No builder's own tests or captures had these cases. The independent code reviews predicted them from code.

## Data bug found by review and confirmed in the code
- d-critic only: the Add entry dialog checks overlaps against the entries on screen, then tells the server the user confirmed. An overlapping entry in another week is saved with no question. The other four ask the server first.

## Same test failing at random
"Error: not visible" (a block measured while the page still loads) hit d-critic once and a-frontend-design once; both passed on another run.

## A hole in this benchmark
"Blocks at their exact time" checks the blocks that are drawn. An entry that is swallowed into a "2 entries" box, or lies under another one, isn't counted as missing, and on the short-entry week the check returned nothing. All five variants pass it while the screens above are wrong. A check that starts from the seeded data (every entry can be found, read and clicked) would have caught it.
