## ux-bench: v0-baseline

| KPI | Value |
|---|---|
| axe rules violated (critical / serious / moderate / minor) | 0 / 1 / 0 / 0 |
| axe failing nodes (critical / serious / moderate / minor) | 0 / 96 / 0 / 0 |
| Color-contrast failing nodes | 0 |
| Targets under 24x24 px, week view (1440 / 375) | 0 / 0 |
| Content utilization at 1440x900, % (week / day) | 60.7 / 60.7 |
| Distinct font sizes / text colors / background colors | light 5 / 8 / 14, dark 5 / 6 / 14 |
| CLS (load / F1) | 0 / n/a |
| Time to open the picker (ms, median of 5) | n/a |
| Tab presses to complete F5 | n/a |
| Clicks to complete F1 to F4 | F1 n/a, F2 n/a, F3 4, F4 n/a |
| Block fidelity, blocks within 2 px | 72 of 72 (1) |
| Spacing values on the 4 px grid | 0.442 (123 of 278) |
| Motion durations in use (ms x elements) | 100 x 17, 2000 x 1 |
| Alignment share | todo |
| Calendar first-load JS, KB (raw / gzip) | 818.8 / 268.3 |
| New runtime dependencies | 0 |

### Flows
- F1 Pick Last week: unavailable (no dateTrigger control)
- F2 Zoom in twice, out three times: unavailable (no zoomIn control)
- F3 Week, Day, Week, previous, next: ok · [mp4](https://github.com/ronaldris21/ai-orchestration-projects/blob/de719f233424e3f3f195aa65c6336facda3fd23a/projects/hourglass/docs/ux-bench/v0-baseline/flows/F3.mp4?raw=true)

![F3 Week, Day, Week, previous, next](https://github.com/ronaldris21/ai-orchestration-projects/blob/de719f233424e3f3f195aa65c6336facda3fd23a/projects/hourglass/docs/ux-bench/v0-baseline/flows/F3.gif?raw=true)

- F4 Create an entry from an empty slot: unavailable (clicking or dragging an empty slot opened no dialog)
- F5 Keyboard only: open the date field, pick a day, Escape: unavailable (no dateTrigger control)

### Screens

<details><summary>calendar-week</summary>

<table><tr><th>desktop-light</th><th>desktop-dark</th><th>mobile-light</th><th>mobile-dark</th></tr><tr><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/de719f233424e3f3f195aa65c6336facda3fd23a/projects/hourglass/docs/ux-bench/v0-baseline/screens/calendar-week-desktop-light.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/de719f233424e3f3f195aa65c6336facda3fd23a/projects/hourglass/docs/ux-bench/v0-baseline/screens/calendar-week-desktop-light.png?raw=true" alt="calendar-week desktop-light" width="320"></a></td><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/de719f233424e3f3f195aa65c6336facda3fd23a/projects/hourglass/docs/ux-bench/v0-baseline/screens/calendar-week-desktop-dark.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/de719f233424e3f3f195aa65c6336facda3fd23a/projects/hourglass/docs/ux-bench/v0-baseline/screens/calendar-week-desktop-dark.png?raw=true" alt="calendar-week desktop-dark" width="320"></a></td><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/de719f233424e3f3f195aa65c6336facda3fd23a/projects/hourglass/docs/ux-bench/v0-baseline/screens/calendar-week-mobile-light.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/de719f233424e3f3f195aa65c6336facda3fd23a/projects/hourglass/docs/ux-bench/v0-baseline/screens/calendar-week-mobile-light.png?raw=true" alt="calendar-week mobile-light" width="140"></a></td><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/de719f233424e3f3f195aa65c6336facda3fd23a/projects/hourglass/docs/ux-bench/v0-baseline/screens/calendar-week-mobile-dark.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/de719f233424e3f3f195aa65c6336facda3fd23a/projects/hourglass/docs/ux-bench/v0-baseline/screens/calendar-week-mobile-dark.png?raw=true" alt="calendar-week mobile-dark" width="140"></a></td></tr></table>

</details>


<details><summary>calendar-day</summary>

<table><tr><th>desktop-light</th><th>desktop-dark</th><th>mobile-light</th><th>mobile-dark</th></tr><tr><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/de719f233424e3f3f195aa65c6336facda3fd23a/projects/hourglass/docs/ux-bench/v0-baseline/screens/calendar-day-desktop-light.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/de719f233424e3f3f195aa65c6336facda3fd23a/projects/hourglass/docs/ux-bench/v0-baseline/screens/calendar-day-desktop-light.png?raw=true" alt="calendar-day desktop-light" width="320"></a></td><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/de719f233424e3f3f195aa65c6336facda3fd23a/projects/hourglass/docs/ux-bench/v0-baseline/screens/calendar-day-desktop-dark.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/de719f233424e3f3f195aa65c6336facda3fd23a/projects/hourglass/docs/ux-bench/v0-baseline/screens/calendar-day-desktop-dark.png?raw=true" alt="calendar-day desktop-dark" width="320"></a></td><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/de719f233424e3f3f195aa65c6336facda3fd23a/projects/hourglass/docs/ux-bench/v0-baseline/screens/calendar-day-mobile-light.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/de719f233424e3f3f195aa65c6336facda3fd23a/projects/hourglass/docs/ux-bench/v0-baseline/screens/calendar-day-mobile-light.png?raw=true" alt="calendar-day mobile-light" width="140"></a></td><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/de719f233424e3f3f195aa65c6336facda3fd23a/projects/hourglass/docs/ux-bench/v0-baseline/screens/calendar-day-mobile-dark.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/de719f233424e3f3f195aa65c6336facda3fd23a/projects/hourglass/docs/ux-bench/v0-baseline/screens/calendar-day-mobile-dark.png?raw=true" alt="calendar-day mobile-dark" width="140"></a></td></tr></table>

</details>

- picker-open: unavailable (no dateTrigger control)
- zoom-max: unavailable (no zoomIn control)
- zoom-min: unavailable (no zoomOut control)

<details><summary>tracker</summary>

<table><tr><th>desktop-light</th><th>desktop-dark</th><th>mobile-light</th><th>mobile-dark</th></tr><tr><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/de719f233424e3f3f195aa65c6336facda3fd23a/projects/hourglass/docs/ux-bench/v0-baseline/screens/tracker-desktop-light.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/de719f233424e3f3f195aa65c6336facda3fd23a/projects/hourglass/docs/ux-bench/v0-baseline/screens/tracker-desktop-light.png?raw=true" alt="tracker desktop-light" width="320"></a></td><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/de719f233424e3f3f195aa65c6336facda3fd23a/projects/hourglass/docs/ux-bench/v0-baseline/screens/tracker-desktop-dark.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/de719f233424e3f3f195aa65c6336facda3fd23a/projects/hourglass/docs/ux-bench/v0-baseline/screens/tracker-desktop-dark.png?raw=true" alt="tracker desktop-dark" width="320"></a></td><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/de719f233424e3f3f195aa65c6336facda3fd23a/projects/hourglass/docs/ux-bench/v0-baseline/screens/tracker-mobile-light.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/de719f233424e3f3f195aa65c6336facda3fd23a/projects/hourglass/docs/ux-bench/v0-baseline/screens/tracker-mobile-light.png?raw=true" alt="tracker mobile-light" width="140"></a></td><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/de719f233424e3f3f195aa65c6336facda3fd23a/projects/hourglass/docs/ux-bench/v0-baseline/screens/tracker-mobile-dark.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/de719f233424e3f3f195aa65c6336facda3fd23a/projects/hourglass/docs/ux-bench/v0-baseline/screens/tracker-mobile-dark.png?raw=true" alt="tracker mobile-dark" width="140"></a></td></tr></table>

</details>


<details><summary>reports-summary</summary>

<table><tr><th>desktop-light</th><th>desktop-dark</th><th>mobile-light</th><th>mobile-dark</th></tr><tr><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/de719f233424e3f3f195aa65c6336facda3fd23a/projects/hourglass/docs/ux-bench/v0-baseline/screens/reports-summary-desktop-light.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/de719f233424e3f3f195aa65c6336facda3fd23a/projects/hourglass/docs/ux-bench/v0-baseline/screens/reports-summary-desktop-light.png?raw=true" alt="reports-summary desktop-light" width="320"></a></td><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/de719f233424e3f3f195aa65c6336facda3fd23a/projects/hourglass/docs/ux-bench/v0-baseline/screens/reports-summary-desktop-dark.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/de719f233424e3f3f195aa65c6336facda3fd23a/projects/hourglass/docs/ux-bench/v0-baseline/screens/reports-summary-desktop-dark.png?raw=true" alt="reports-summary desktop-dark" width="320"></a></td><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/de719f233424e3f3f195aa65c6336facda3fd23a/projects/hourglass/docs/ux-bench/v0-baseline/screens/reports-summary-mobile-light.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/de719f233424e3f3f195aa65c6336facda3fd23a/projects/hourglass/docs/ux-bench/v0-baseline/screens/reports-summary-mobile-light.png?raw=true" alt="reports-summary mobile-light" width="140"></a></td><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/de719f233424e3f3f195aa65c6336facda3fd23a/projects/hourglass/docs/ux-bench/v0-baseline/screens/reports-summary-mobile-dark.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/de719f233424e3f3f195aa65c6336facda3fd23a/projects/hourglass/docs/ux-bench/v0-baseline/screens/reports-summary-mobile-dark.png?raw=true" alt="reports-summary mobile-dark" width="140"></a></td></tr></table>

</details>

