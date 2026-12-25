# Measurements, round 2 (same harness, same unseen data, captured back to back)

Pixels are the top of the first data row, desktop 1440x900 / phone 375x812. Lower means data sooner.

| | v0-baseline | control | a-frontend-design | b-impeccable | c-library | d-critic |
|---|---|---|---|---|---|---|
| first row, projects-default | 249/289 | 233/353 | 233/321 | 213/261 | 233/269 | 165/229 |
| first row, team-default | 370/479 | 321/341 | 189/273 | 237/357 | 257/381 | 149/209 |
| first row, summary-week | 797/1101 | 557/625 | 543/579 | 530/578 | 542/674 | 530/606 |
| first row, detailed-week | 485/711 | 290/274 | 298/290 | 266/270 | 274/322 | 258/254 |
| first row, weekly-week | 413/605 | 289/394 | 298/378 | 269/350 | 278/414 | 262/334 |
| names or texts cut, projects | 3/3 | 0/0 | 2/3 | 3/3 | 3/7 | 0/0 |
| names or texts cut, team | 3/5 | 0/0 | 2/33 | 2/3 | 2/6 | 0/0 |
| names or texts cut, detailed | 0/3 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 |
| clicks to archive a project and undo it | 8 | 3 | 3 | 3 | 3 | 3 |
| first-load JS /projects, KB gzip | 259 | 261.3 | 264.8 | 261.1 | 264.3 | 262.5 |
| first-load JS /reports/summary, KB gzip | 265.7 | 269.8 | 273.8 | 272.6 | 290.2 | 270.9 |

All six versions: 7 of 7 task flows complete, every seeded item found, readable and clickable (36 of 36 scenes), no layout shift, no new axe rule (one known problem on every screen, the account menu).
Targets under 24 px: the 31 day bars of the month chart on the phone in every version, and also on desktop in the control; the 12 month bars of the year chart on the phone in a, b and c (52 week bars in today's app, desktop too); one in the Create project dialog in a and today's app. So no design meets the 0-small-targets gate on every screen, d comes closest.
On the phone, 41 of 41 Detailed rows show their duration in every new design, 0 of 41 in today's app.
