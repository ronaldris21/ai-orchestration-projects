# Second critique: one fresh Opus critic per page, all six versions side by side under random names, 12-point rubric (1 to 5)

| | v0-baseline | control | a-frontend-design | b-impeccable | c-library | d-critic |
|---|---|---|---|---|---|---|
| projects | 2.75 | 3.58 | 3.25 | 3.67 | 3.50 | 4.33 |
| team | 2.17 | 3.58 | 3.50 | 3.67 | 3.58 | 3.83 |
| reports | 2.50 | 3.50 | 3.50 | 3.75 | 3.25 | 4.00 |
| mean | 2.47 | 3.55 | 3.42 | 3.70 | 3.44 | 4.05 |

d-critic was built with a critic that used this same rubric, so this table favors it by design. The blind judges did not use the rubric.

## Findings to fix before shipping

### control
- projects, severity 2: Title, two filters, a full-width sort, search and the count push the first project to about y = 354. Only about seven projects fit on the first screen. **Put status, client and sort on one row and the count next to the title.**
- projects, severity 2: Only Name carries an arrow. Client and Tracked look like plain labels, so nothing says the list can be sorted by them. **Show a muted two-way arrow on every sortable header at rest.**
- team, severity 2: 'Remove' takes a line of its own, so each person needs 93 to 109 px and only about four of 27 fit on the first screen. **Move Remove into a row menu beside the role control.**
- reports, severity 2: At 31 days the labels run into each other ('Nov 11Nov 13Nov 15', 'Nov 25Nov 27Nov 29'), so a bar can't be matched to its date on a desktop screen. **Label every fourth or fifth day when the chart card is this narrow.**
- reports, severity 2: The list is cut through the sixth row's client name with no sign that more follows. Slices 7 and 8, including the gray 'Other', have no visible name. **Fit all 8 groups by using one line per group, or let the card grow; never clip a row.**
- reports, severity 2: The small slices carry no number, and purple and green each appear twice. They can't be matched to the legend, with or without color. **Put the number outside a small slice with a short line, and don't repeat a color.**
- reports, severity 2: The year is cut off on a 1440 px screen, although there is free space before Export CSV. The phone's Summary date is cut the same way. **Let the field grow to its text and drop the year when it is the current one.**

### a-frontend-design
- projects, severity 2: One project with 372:45 shrinks the other bars to dots, so 11 of 12 bars say nothing while taking about 100 px from the names. **Remove the bars, or show them only when the list is sorted by Tracked.**
- projects, severity 2: The search is typed but all 14 projects and '14 projects' still show, with nothing that says a filter is running. **Dim the old rows and mark them busy until the filtered list arrives.**
- projects, severity 2: Only Name carries an arrow. Client and Tracked look like plain labels, so nothing says the list can be sorted by them. **Show a muted two-way arrow on every sortable header at rest.**
- team, severity 3: Names are cut to 'Agency Perso...' and emails to 'agency01@ux....', so people look identical exactly where their role is changed or they are removed. **Let the name wrap to two lines under 768 px, and shrink the role control and the space around the remove icon.**
- reports, severity 3: The bars are scaled to the largest row, so 46.0% fills the whole track, just as 62.6% does in the year view. On a track under a percentage, a full bar reads as 100%. **Scale the bar to 100% of the total, or remove it, since the number and the donut already say it.**
- reports, severity 2: The fixed Total column cuts the figure to '2:38:0' and the header to 'Nov 2'. There is no shadow or line, so it looks like a wrong value rather than something to scroll. **Add an edge shadow at the fixed column, as 563 does, and size the days so a figure isn't cut at rest.**
- reports, severity 2: Six slices have no number, and purple and green each appear twice. They can't be matched to the legend without color, and hardly with it. **Put numbers outside small slices with a short line, and don't repeat a color.**

### b-impeccable
- projects, severity 2: The pencil repeats the menu's Edit and takes the width the text needs: 'Regional reporting consolidation an...' and 'Non-billa...' are cut. **Hide the pencil on phones and keep Edit in the menu.**
- projects, severity 2: Only Name carries an arrow. Client and Tracked look like plain labels, so nothing says the list can be sorted by them. **Show a muted two-way arrow on every sortable header at rest.**
- projects, severity 2: The name and the client are both cut on a 1440 px screen, so 'phase 3b', the part that tells it apart, is lost. **Let the name wrap to two lines.**
- team, severity 2: The owner's email starts 38 px and the role 88 px to the left of everyone else's. The first row looks broken and the columns do not read as columns. **Use fixed column widths for all rows, and put the note under the role or in the last column without moving the others.**
- team, severity 2: The first person starts at y = 357 and each takes about 97 px, so four or five of 27 people are visible. **Put role and a row menu beside the name, and shorten the invite block.**
- reports, severity 3: The patterns are rotated between ring and legend. Pine Street Dental and Orbit share amber, and each one's swatch shows the hatch direction the other has in the ring; Vela Music is vertical in the ring and horizontal in the legend. Someone matching by pattern picks the wrong client. **Draw ring and swatch from the same unrotated pattern, or put the numbered badges of 563 on slices and legend. Don't reuse a color within 8 groups.**
- reports, severity 3: The year is missing. The other designs show this same range as 2024, so here it reads as this January and the empty result looks like lost time. Weekly does show the year. **Show the year whenever the range is not in the current year, in every report.**

### c-library
- projects, severity 3: At 375 px they are cut to 'All clien' and 'Name /'. The person can't read which sort is on or its direction. **Move the count off that row, or give the sort its own width, so that every selected value reads in full.**
- projects, severity 2: The name is cut after two words, and 'Billable' or 'Non-billable' is cut in many rows. Projects with similar long names can't be told apart. **Allow two lines for the name, and drop 'Billable' so only 'Non-billable' is shown.**
- team, severity 2: The role column takes over half the width and leaves a gap beside the badge, while 'Agency Person 01' wraps and every email is cut, even 'pages@ux.exam...'. **Size the role column to its content and give the rest to name and email.**
- team, severity 2: With 1100 px available, removing a person is still an unlabeled icon, while pending invites use the word 'Revoke'. **Write 'Remove' on desktop, and use a labeled menu on the phone.**
- reports, severity 2: The dates touch and overlap: 'Nov 23Nov 24Nov 25Nov 26'. The default seven-day chart can't be read at 375 px. **Show weekday and day number only ('Mon 23'), as 563 and 926 do.**
- reports, severity 2: Six slices have no number, and purple and green each appear twice, so the number system fails exactly where it is needed. Without color they can't be told apart. **Place numbers outside small slices with a short line, and don't repeat a color.**
- reports, severity 2: The duration sits mid-row beside the project, ends at about x = 293 of 375 and aligns with nothing, while the row's corner holds the menu. Durations are hard to scan down the list. **Put the duration on the first line at the right edge, across from the description.**

### d-critic
- projects, severity 2: There is no 'Projects' title at 375 px. Search and Create project start the page, so only the count line says where the person is. **Put a compact 'Projects' title on the count line, for example 'Projects · 13'.**
- team, severity 2: The page title is missing on the phone. The first thing is 'Add new member' or a search field, so nothing names the page. **Keep a compact 'Team' title with the count, and drop the 'Members' line to pay for it.**
- team, severity 2: The message covers the 'Copied' button it reports on, plus the role and Revoke of the same row. **Keep only the button's own confirmation, or move the message away from the row.**
- reports, severity 2: The tag icon is drawn over the end of 'Mireille Dubois-Laurent', so the name is damaged and the tag control is hard to see. Any long name with a tag will do this. **Give the date and person line its own width and shorten it with an ellipsis before the tag.**
- reports, severity 2: The thin hatched blue and green slices break into slivers that look like several groups, and they have no number, so they can't be matched to the legend. **Leave small slices solid and put their number outside with a short line.**
