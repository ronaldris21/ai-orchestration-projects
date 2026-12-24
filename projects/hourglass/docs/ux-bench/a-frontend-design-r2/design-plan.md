# Arm A, round 2: Projects, Team, Reports

Method: Anthropic's `frontend-design` skill (read, not installed). Pass 1 plans, pass 2 reviews the plan against the brief and changes what reads as generic, then build, then at most two critique rounds on captures. This continues `../a-frontend-design/design-plan.md`.

## Pass 1: the plan

### Ground
The subject is time that a small agency has already logged and now has to account for. The people here are not tracking; they are checking. An owner asks "how much went into Acme this month", "who is on the team", "which projects are alive". Each page's job is to answer that before it offers a control.

### Color (existing tokens, the calendar's roles, no new values)
| role | token | used for |
|---|---|---|
| Sheet | `card` | the one surface that holds data on a page |
| Desk | `background` | everything around it |
| Ink | `foreground` | names and hours |
| Pencil | `muted-foreground` | labels, second lines, "no time yet" |
| Glass | `primary` | the current tab, the selected date, links and the primary action |
| Paint | project colors | a project, nothing else |

### Type (system stack, per direction)
Page title 24/600. Headline number 20/600 tabular. Row name 14/500. Numbers 14 tabular, right-aligned in columns. Labels and second lines 12/400. Table headers 12/500 sentence case.

### Layout
One sentence: a title row that carries the page's one action, one row of controls, then a single sheet that starts high and holds both the numbers and the things that change how the numbers are read.

Projects, 1440
```
Projects                                                [+ Create project]
[Active v] [All clients v] [Search by name     ]            12 projects
+--------------------------------------------------------------------------+
| Name ^              Client        Tracked               Billable         |
| o Website redesign  Acme Co       ======     142:10:00  Billable    / :  |
| o Trade show booth  Stark         No time yet           Billable    / :  |
+--------------------------------------------------------------------------+
```
Projects, 375
```
Projects                    [+ Create project]
[Active v] [All clients v]
[Search by name              ]
[Sort: Name v]        12 projects
+-------------------------------------------+
| o Website redesign             142:10:00  |
|   Acme Co, billable             ====    : |
+-------------------------------------------+
```
Team, 1440
```
Team  9 people            [Invite by email        ] [Member v] [Invite]
[Search people      ]   (from 10 people up)
+--------------------------------------------------------------------------+
| (PO) Paula Owner [You]   paula@..          Owner                         |
| (SO) Sam Okafor          sam@..           [Member v]              Remove |
+--------------------------------------------------------------------------+
Pending invites
| new.admin@..   Admin   Expires in 1 day            [Copy link]   Revoke  |
```
Summary, 1440x900
```
Reports   [Summary|Detailed|Weekly]
[cal This week v] [Team v][Client v][Project v][Tag v][All entries v][Description    ] [Export CSV]
  Client: Acme Co x   Clear filters                (only when filtered)
+--------------------------------------------------------------------------+
| Total 38:12:00   Billable 30:05:00                  # billable // not    |
|   ▂ ▅ ▇ ▃ ▆ ▁ ▁                                                         |
+--------------------------------------------------------------------------+
+----------------------------------------------------+ +-------------------+
| Group by [Project v]  Then by [None v]             | | By project        |
| Project                    Duration    % of total  | |   (ring, numbered)|
| 1 o Website redesign Acme  ====  12:00:00    31.4% | | 1 Website  12:00  |
+----------------------------------------------------+ +-------------------+
```
Summary, 375
```
Reports [Summary|Detailed|Weekly]
[cal This week v          ] [Filters (1)]
Client: Acme Co x   Clear filters
Total 38:12:00   Billable 30:05:00
```
Detailed: the same header and controls, then one sheet: totals, rows, pager. Under 760px of sheet width a row becomes a three-line block (description and duration, project and menu, tags, billable and time).
Weekly: the date field picks a week, with previous and next beside it. The sheet's head holds the total and the Project/User switch; the first column and the total stay put while days scroll.

Alignment: every page shares one left edge (title, controls, sheet) and one right edge (action, export, sheet). Text left, numbers right, headers align with their column.

### Signature
The calendar's day tally (a thin bar split by project color on a shared scale) continues as the **share bar**: in the Tracked column of Projects and in the Duration column of the Summary table, a 6px bar in the project's color, as long as the row's share of the largest row on screen. It turns a column of clock strings into something that can be compared without reading. It is the only decoration; it is always beside the exact number and hidden from screen readers.

### Principles
1. The answer is above the controls' second row.
2. A control sits on the thing it changes: grouping on the table, the range and filters above everything they filter.
3. One control per fact: a role is shown once, and that one thing is how it is changed.
4. Color means a project, or (teal) now, selection and action.
5. Every change says what happened, in the words of the button that did it (Archive, "archived"; Copy link, "Link copied").

## Pass 2: the review, and what changed
Questions asked of each part: would I have drawn this for any dashboard? Does it encode something true? Does the brief ask for it?

| pass 1 idea, or the reflex behind it | problem | changed to |
|---|---|---|
| Stat cards above reports (Total, Billable, Projects, Top client) | The stock dashboard answer, and item 17 forbids a totals card. | Two numbers in the head of the sheet they total. |
| A role badge plus a role select plus Save | Item 11. | One button that reads as the role and opens a menu that says what each role can do; a confirmation names the person and the new role. |
| Invite as a large card | Item 10: the list is the page. | One compact form on the title row. |
| Avatars in eight colors | Color would stop meaning "project". | Neutral initials. |
| Donut with gray shades, or a rainbow of chart tokens | Gray fails item 19; color alone fails without color. | Categorical tokens plus a number on each slice and on its legend row, so it reads in grayscale. Past 8 groups, "Other". |
| A filter drawer on phones | A second copy of every filter, and a second set of names for tests and screen readers. | The same filter group, folded behind "Filters (n)" under 768px. |
| 52 weekly bars for a year | Unreadable at 375. | Month bars past half a year. |
| Share bars on every numeric column, tinted rows, big header numbers per column | Decoration that competes with the signature. | One share bar per table, in the one column that is compared. |
| Sparklines per project | Looks informative, answers nothing the brief asks, needs a second query. | Cut. |

## Where the skill and the brief or direction disagree (brief and direction win)
- The skill asks for a distinctive type pairing and palette. Direction keeps the system stack and the measured tokens. No new font or color.
- The skill asks for a hero and a memorable opening. These are working pages; the opening is the answer (brief, "Answer first").
- The skill suggests a page-load sequence. Direction limits motion to 100-300ms state changes. None added.
- The skill warns against the card-and-shadow look. Direction specifies `rounded-lg`, `shadow-xs` cards. Kept, but one sheet per question instead of a grid of cards.
- Direction says tables scroll sideways on phones; brief items 7, 20 and 21 require the key values without scrolling. Brief wins.
- Direction says non-project donut slices are foreground mixed into card; brief item 19 asks for more than gray. Brief wins.

## Critique rounds
### Round 1 (first `pnpm ux-bench` capture)
| seen in the captures | cause | change |
|---|---|---|
| Projects at 1440: the sort select and the count hang off the right edge | their row was a size container of its own, so it collapsed to no width | it is a plain row again |
| Team at 375: "Remove" printed over its own icon and over the role button | the container query was written `max-@[640px]:`, which Tailwind 4 ignores | `@max-[640px]:` |
| Summary at 1440: the table header at y=531 (item 15 asks under 520) | chart too tall | 176px chart |
| Summary at 375: the seven date labels run into each other | 12px labels in 35px slots | the day number alone under the weekday |
| Axis labels and legend numbers at 11px | below direction's 12px floor | 12px |
| "Group by" lost its visible label at 375 | hidden to save width | shown; the selects shrink instead |
| The share bar starts far from the right-aligned number it draws | left-anchored fill | fill ends under the number |
| Weekly at 375: barely one day fits between the names and the total | day headers on one line | weekday over date |
| A year-long range reads "Dec 1 – Nov 29" | no year on the first date, and the year hidden on phones | both years when they differ |

### Round 2 (second capture)
| seen in the captures | cause | change |
|---|---|---|
| Share bars under "% of total" read as stray dots | each bar was a share of the total, and most rows are under 12% of it | drawn against the largest row, which fills the bar, as in Projects |
| The year's date range is cut off in the date field | field too narrow for two years | wider field |
| Weekly at 375: the first day's figure is cut by the Total column | 96px day columns | 64px on phones, so two whole days fit |
| Then project names cut to five letters | the narrower name column | names take a second line on phones |

Stopped after two rounds, as the arm's process sets.
