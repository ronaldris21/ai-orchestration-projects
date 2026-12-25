# Critic on D, round 2 (screenshots of d78d9aed373b)

**Scores** (all three pages together)

| # | Criterion | Score | Note |
|---|---|---|---|
| 1 | Task success | 4 | |
| 2 | Hierarchy | 4 | |
| 3 | Grouping | 4 | |
| 4 | Consistency | 3 | `projects-default-desktop-light` native selects, `summary-week-desktop-light` custom dropdowns beside native ones, `weekly-week-desktop-light` segmented "Group by" |
| 5 | Targets and choices | 4 | |
| 6 | Feedback and status | not scored | No shot shows a save, a toast, loading or busy numbers |
| 7 | States | 4 | Empty and no-match states are good; loading and error are not shown |
| 8 | Error prevention and recovery | not scored | No shot shows validation, a failure, undo or a confirmation |
| 9 | Recognition and efficiency | 4 | Keyboard use can't be judged from stills |
| 10 | Minimalism and density | 4 | |
| 11 | Motion purpose | not scored | Still images only |
| 12 | Responsive and accessible | 4 | Judged at 375 and 1440 only; no 768, keyboard or axe evidence |

**Findings** (worst first)

*Reports*

1. **`weekly-week-mobile-light`, the day columns.**
   - Problem: only Mon and Tue show, and nothing signals that Wed to Sun are off to the side. Rows such as "Data warehouse 2:04:00" have blank day cells, so the hours look unaccounted for.
   - Criterion 12, severity 2.
   - Change: size the columns so the next day is partly visible, or add an edge shadow while more columns remain. It costs no data space.
2. **`detailed-week-mobile-light`, the entry cards.**
   - Problem: the time range starts at a different x on different entries (2:20 PM sits indented, 12:00 PM doesn't), and it doesn't line up with the date below. Each entry is about 130 px tall, so only about four and a half fit on a screen.
   - Criteria 3 and 10, severity 2.
   - Change: left-align the time with the description, and tighten the gaps around the project line. It costs nothing if the edit targets keep their size.
3. **`summary-week-mobile-light-full` and `summary-year-mobile-light`, table names; also the client labels in `summary-week-desktop-light` and `weekly-week-desktop-light`.**
   - Problem: names cut to "Customer onboardi…", "Soylent Fo…" and "Soyl…". On desktop this happens with empty space still in the row.
   - Criterion 7, severity 2.
   - Change: let the Summary name wrap to two lines on phones, and let the client label use the free width on desktop. The cost is a slightly taller row for long names.
4. **"Group by" in `summary-week-desktop-light` compared with `weekly-week-desktop-light`.**
   - Problem: the same choice is a native select on Summary and a segmented control on Weekly. The filter row also mixes custom dropdowns (Team, Client) with a native one ("All entries").
   - Criterion 4, severity 1.
   - Change: use one dropdown style in the toolbars, and the same "Group by" control on both reports. It costs no space.
5. **`summary-week-desktop-light-full` and `summary-year-desktop-light-full`, the donut.**
   - Problem: colors repeat within one chart (two pinks, two greens or two blues), so a slice can only be matched to its row by reading the small numbers.
   - Criterion 12, severity 1.
   - Change: give the eight slices distinct chart colors or patterns, and keep the numbers. The table's dots would then differ from the slices, unless they stay as project identity only.

*Team*

6. **`team-default-mobile-light-full`, pending invites.**
   - Problem: revoke is a bare trash icon directly above "Copy link". Desktop says "Revoke", and member rows on the same phone screen use a ⋮ menu. A mis-tap risks cancelling an invite; the shots don't show whether it asks first.
   - Criteria 4 and 8, severity 2.
   - Change: put revoke behind the same ⋮ menu as members. It costs one extra tap and no space.
7. **`team-default-desktop-light`, the long member's email.**
   - Problem: it is cut at "…fitzgerald@a…", so the domain can't be checked before changing a role or removing the person. The phone shot cuts it even earlier.
   - Criterion 7, severity 2.
   - Change: let the email wrap to a second line. That row is already two lines on desktop, so it costs nothing there.
8. **`team-default-desktop-light`, pending invites compared with members.**
   - Problem: role and expiry are right-aligned as one string, so invite roles don't line up under member roles and the eye has to cross the whole row from the email.
   - Criterion 3, severity 1.
   - Change: start role and expiry at the members' role column. It costs no space.

*Projects*

9. **`projects-default-mobile-light`, the long project name.**
   - Problem: it wraps to seven lines and takes the room of about three rows.
   - Criterion 10, severity 1.
   - Change: narrow the Tracked and ⋮ columns to widen the name. If you clamp it to three lines, the full name must stay reachable.
10. **`projects-empty-desktop-light` and `projects-empty-mobile-light`.**
    - Problem: "Create project" and "Create your first project" do the same thing on one screen, above search and filters that have nothing to act on.
    - Criterion 10, severity 1.
    - Change: hide the toolbar's search, filters and button while the workspace has no projects, and keep the title and the empty-state button. It costs a small layout change when the first project appears.

**What must not change**
- The data starts high on every page, with the totals attached to the table or chart and one date field across the reports.
- Team shows one role control per person, with "You" marked and a plain explanation for members who can't edit.
- Phone rows keep tracked time, duration and totals visible, and the chart stays readable without color through hatching and numbered slices.

**Not checked:** there are no shots with active report filters, an admin view of Team, a member view of Projects, or loading and error states. I read the screenshots directly and made no crops.
