## ux-bench: a-frontend-design

| KPI | Value |
|---|---|
| axe rules violated (critical / serious / moderate / minor) | 0 / 1 / 0 / 0 |
| axe failing nodes (critical / serious / moderate / minor) | 0 / 8 / 0 / 0 |
| Color-contrast failing nodes | 0 |
| Targets under 24x24 px, week view (1440 / 375) | 0 / 0 |
| Content utilization at 1440x900, % (week / day) | 73.1 / 73.1 |
| Distinct font sizes / text colors / background colors | light 5 / 8 / 15, dark 5 / 6 / 16 |
| CLS (load / F1) | 0 / 0 |
| Time to open the picker (ms, median of 5) | 45.2 |
| Tab presses to complete F5 | 17 |
| Clicks to complete F1 to F4 | F1 2, F2 5, F3 4, F4 2 |
| Block fidelity, blocks within 2 px | 172 of 172 (1) |
| Spacing values on the 4 px grid | 0.598 (193 of 323) |
| Motion durations in use (ms x elements) | 100 x 27, 150 x 2, 200 x 7 |
| Alignment share | todo |
| Calendar first-load JS, KB (raw / gzip) | 868.1 / 284.6 |
| New runtime dependencies | 0 |

### Flows
- F1 Pick Last week: ok · [mp4](https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/flows/F1.mp4?raw=true)

![F1 Pick Last week](https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/flows/F1.gif?raw=true)

- F2 Zoom in twice, out three times: ok · [mp4](https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/flows/F2.mp4?raw=true)

![F2 Zoom in twice, out three times](https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/flows/F2.gif?raw=true)

- F3 Week, Day, Week, previous, next: ok · [mp4](https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/flows/F3.mp4?raw=true)

![F3 Week, Day, Week, previous, next](https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/flows/F3.gif?raw=true)

- F4 Create an entry from an empty slot: ok · [mp4](https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/flows/F4.mp4?raw=true)

![F4 Create an entry from an empty slot](https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/flows/F4.gif?raw=true)

- F5 Keyboard only: open the date field, pick a day, Escape: ok · [mp4](https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/flows/F5.mp4?raw=true)

![F5 Keyboard only: open the date field, pick a day, Escape](https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/flows/F5.gif?raw=true)


### Screens

<details><summary>calendar-week</summary>

<table><tr><th>desktop-light</th><th>desktop-dark</th><th>mobile-light</th><th>mobile-dark</th></tr><tr><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/calendar-week-desktop-light.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/calendar-week-desktop-light.png?raw=true" alt="calendar-week desktop-light" width="320"></a></td><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/calendar-week-desktop-dark.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/calendar-week-desktop-dark.png?raw=true" alt="calendar-week desktop-dark" width="320"></a></td><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/calendar-week-mobile-light.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/calendar-week-mobile-light.png?raw=true" alt="calendar-week mobile-light" width="140"></a></td><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/calendar-week-mobile-dark.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/calendar-week-mobile-dark.png?raw=true" alt="calendar-week mobile-dark" width="140"></a></td></tr></table>

</details>


<details><summary>calendar-day</summary>

<table><tr><th>desktop-light</th><th>desktop-dark</th><th>mobile-light</th><th>mobile-dark</th></tr><tr><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/calendar-day-desktop-light.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/calendar-day-desktop-light.png?raw=true" alt="calendar-day desktop-light" width="320"></a></td><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/calendar-day-desktop-dark.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/calendar-day-desktop-dark.png?raw=true" alt="calendar-day desktop-dark" width="320"></a></td><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/calendar-day-mobile-light.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/calendar-day-mobile-light.png?raw=true" alt="calendar-day mobile-light" width="140"></a></td><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/calendar-day-mobile-dark.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/calendar-day-mobile-dark.png?raw=true" alt="calendar-day mobile-dark" width="140"></a></td></tr></table>

</details>


<details><summary>picker-open</summary>

<table><tr><th>desktop-light</th><th>desktop-dark</th><th>mobile-light</th><th>mobile-dark</th></tr><tr><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/picker-open-desktop-light.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/picker-open-desktop-light.png?raw=true" alt="picker-open desktop-light" width="320"></a></td><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/picker-open-desktop-dark.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/picker-open-desktop-dark.png?raw=true" alt="picker-open desktop-dark" width="320"></a></td><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/picker-open-mobile-light.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/picker-open-mobile-light.png?raw=true" alt="picker-open mobile-light" width="140"></a></td><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/picker-open-mobile-dark.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/picker-open-mobile-dark.png?raw=true" alt="picker-open mobile-dark" width="140"></a></td></tr></table>

</details>


<details><summary>zoom-max</summary>

<table><tr><th>desktop-light</th><th>desktop-dark</th><th>mobile-light</th><th>mobile-dark</th></tr><tr><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/zoom-max-desktop-light.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/zoom-max-desktop-light.png?raw=true" alt="zoom-max desktop-light" width="320"></a></td><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/zoom-max-desktop-dark.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/zoom-max-desktop-dark.png?raw=true" alt="zoom-max desktop-dark" width="320"></a></td><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/zoom-max-mobile-light.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/zoom-max-mobile-light.png?raw=true" alt="zoom-max mobile-light" width="140"></a></td><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/zoom-max-mobile-dark.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/zoom-max-mobile-dark.png?raw=true" alt="zoom-max mobile-dark" width="140"></a></td></tr></table>

</details>


<details><summary>zoom-min</summary>

<table><tr><th>desktop-light</th><th>desktop-dark</th><th>mobile-light</th><th>mobile-dark</th></tr><tr><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/zoom-min-desktop-light.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/zoom-min-desktop-light.png?raw=true" alt="zoom-min desktop-light" width="320"></a></td><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/zoom-min-desktop-dark.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/zoom-min-desktop-dark.png?raw=true" alt="zoom-min desktop-dark" width="320"></a></td><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/zoom-min-mobile-light.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/zoom-min-mobile-light.png?raw=true" alt="zoom-min mobile-light" width="140"></a></td><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/zoom-min-mobile-dark.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/zoom-min-mobile-dark.png?raw=true" alt="zoom-min mobile-dark" width="140"></a></td></tr></table>

</details>


<details><summary>tracker</summary>

<table><tr><th>desktop-light</th><th>desktop-dark</th><th>mobile-light</th><th>mobile-dark</th></tr><tr><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/tracker-desktop-light.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/tracker-desktop-light.png?raw=true" alt="tracker desktop-light" width="320"></a></td><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/tracker-desktop-dark.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/tracker-desktop-dark.png?raw=true" alt="tracker desktop-dark" width="320"></a></td><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/tracker-mobile-light.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/tracker-mobile-light.png?raw=true" alt="tracker mobile-light" width="140"></a></td><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/tracker-mobile-dark.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/tracker-mobile-dark.png?raw=true" alt="tracker mobile-dark" width="140"></a></td></tr></table>

</details>


<details><summary>reports-summary</summary>

<table><tr><th>desktop-light</th><th>desktop-dark</th><th>mobile-light</th><th>mobile-dark</th></tr><tr><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/reports-summary-desktop-light.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/reports-summary-desktop-light.png?raw=true" alt="reports-summary desktop-light" width="320"></a></td><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/reports-summary-desktop-dark.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/reports-summary-desktop-dark.png?raw=true" alt="reports-summary desktop-dark" width="320"></a></td><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/reports-summary-mobile-light.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/reports-summary-mobile-light.png?raw=true" alt="reports-summary mobile-light" width="140"></a></td><td><a href="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/reports-summary-mobile-dark.png?raw=true"><img src="https://github.com/ronaldris21/ai-orchestration-projects/blob/22f9803f66b343064006d166d512de3f09a5e192/projects/hourglass/docs/ux-bench/a-frontend-design/screens/reports-summary-mobile-dark.png?raw=true" alt="reports-summary mobile-dark" width="140"></a></td></tr></table>

</details>

