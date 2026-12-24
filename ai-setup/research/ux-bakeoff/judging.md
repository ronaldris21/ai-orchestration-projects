# Blind judging (2026-12-24)

12 agents, three lenses (person logging time, design lead: Opus 5.6; accessibility: Sonnet 5.6), all 10 pairs in both orders per lens, unnamed left/right sheets of 8 images. 78 comparisons, 18 of them controls: **18 of 18 controls right** (identical pair tied, subtle planted defect found, new design beats today's calendar).
A pair a lens decided differently in the two orders counts as a tie. Each cell: won-tied-lost out of 12.

| | control | a-frontend-design | b-impeccable | c-library | d-critic | agreement (Krippendorff alpha) | flipped with order |
|---|---|---|---|---|---|---|---|
| hierarchy | 3-5-4 | 12-0-0 | 7-2-3 | 1-4-7 | 0-3-9 | 0.37 | 7/30 |
| grouping | 5-6-1 | 4-7-1 | 6-6-0 | 0-3-9 | 2-4-6 | 0.17 | 12/30 |
| density | 3-7-2 | 7-5-0 | 3-9-0 | 3-7-2 | 0-0-12 | 0.74 | 8/30 |
| states | 9-3-0 | 0-6-6 | 8-3-1 | 0-6-6 | 0-8-4 | 0.7 | 7/30 |
| readability | 9-2-1 | 8-4-0 | 1-5-6 | 0-4-8 | 2-5-5 | 0.51 | 8/30 |
| overall | 9-2-1 | 6-4-2 | 6-3-3 | 0-1-11 | 3-2-7 | 0.29 | 6/30 |

## Overall ("ship to a paying customer today"), chance of beating the control, with 95% interval
- a-frontend-design: 0.33 (0.07 to 0.65)
- b-impeccable: 0.29 (0.09 to 0.62)
- c-library: 0.03 (0 to 0.09)
- d-critic: 0.11 (0.03 to 0.27)

An interval that includes 0.5 means the judges can't separate it from the control: a and b. c and d are worse than the control. The judges look at the same screenshots, so the intervals say how sure the judges are about these five builds, not how each approach would do on the next build.

## Worst flaw named, per design (all judges)
### control
- access: Day view replaces the project name with the time range on mid-height entries (e.g. 'Logo review'), leaving project to color alone.
- access: Titles truncate to 'Hom...', 'Pairi...', and short entries show no time range.
- access: No visible add-entry control in the day headers, so adding depends on knowing to click the grid (images 1, 5).
- access: No visible add-entry control, and durations switch format ('1:30' beside '1:30:00') (images 1, 3).
- access: Narrow overlapping blocks show only 'Hom...' 2:00 or 'Revie...' and week view omits durations on short entries (images 1, 3).
- access: Narrow overlapping blocks show only 'Hom...' or 'Revie...' with no project (image 1).
- access: Project names are dropped from many tiles, leaving color as the only project cue, and durations switch between '2:00' and '2:00:00'.
- access: Project names are missing from many tiles, leaving color as the only project cue.
- lead: Overlapping entries lose their titles ('Hom...', 'Incid...') and the dark hour lines are heavy.
- lead: In the week view short entries show no duration and overlapping titles shrink to 'Hom...' or 'Incid...'.
- lead: The project name is dropped from 45-minute and one-hour entries, and the floating earlier/later pills cover entries on the phone.
- lead: The project name is dropped from 45-minute entries, and the zoom buttons are cramped into the grid corner.
- lead: Short entries in the week view show no duration, and overlapping names are cut to a few letters.
- lead: Names of overlapping entries are cut to a few letters, and dark hour lines compete with the data.
- lead: 'This week' never shows the date range in the control, and zoom buttons are cramped in the corner cell.
- lead: Overlapping entries cut names to 'Hom...' and 'Pairi...' while the space below them stays empty.
- user: Overlapping entries in the week shrink to 'Hom...' and 'Pairi...', so I can't tell what they are.
- user: Short entries in the week view show no duration, and overlapping ones are cut to a few letters.
- user: No visible add button on the days, and 45-minute to 1-hour entries drop the project name.
- user: No visible add button on the days, and overlapping entries' names are cut to a few letters.
- user: In the week view short entries show no duration at all.
- user: Overlapping entries show only a few letters of the name (Hom..., Pairi...).
- user: Mid-length entries drop the project name, and there is no visible add button.
- user: Mid-length entries drop the project name, and nothing visible says how to add an entry.
### a-frontend-design
- access: Text of short entries is cut off by the following block (day view, week view and phone).
- access: Short entries have their text sliced by the next block.
- access: Short entries ('Fix the footer link', 'Check-in') have text cut in half.
- access: Short entries have their text sliced in half (images 3, 4, 7); the day color bars rely on color alone.
- access: Short entries are half hidden under the following block on desktop and phone (images 3, 4, 7).
- access: Short entries are half hidden under the following block (images 3, 4, 7).
- access: Short entries are half hidden under the following block on desktop and phone (images 3, 4, 7).
- access: Short entries are overlapped by the next block, so their title and time are cut through the middle.
- lead: Short entries followed by another entry have their text cut in half (Fix the footer link, Check-in).
- lead: Short entries followed by another entry have their text cut in half (Fix the footer link, Check-in).
- lead: Short entries followed by another entry have their text cut in half (Fix the footer link, Check-in).
- lead: Short entries are partly covered by the next entry, cutting through the text of Fix the footer link and Check-in.
- lead: Entries of 10 to 15 minutes are partly covered by the next entry, cutting their text in half.
- lead: Entries of 10 to 15 minutes are partly covered by the next entry, cutting their text in half.
- lead: Entries of 10 to 15 minutes are partly covered by the next entry, cutting their text in half.
- lead: Short entries followed by another are covered so their text is cut in half (Fix the footer link, Check-in).
- user: Entries of 10 to 15 minutes have their text cut in half by the entry below.
- user: Entries of 10 to 15 minutes have their text cut in half by the entry below.
- user: Entries of 10 to 15 minutes have their text cut in half by the entry below.
- user: Short entries such as Fix the footer link and Check-in are half covered by the next entry.
- user: Short entries followed directly by another are cut in half (Fix the footer link, Check-in).
- user: Short entries followed directly by another are cut in half (Fix the footer link, Check-in).
- user: Short entries followed directly by another are cut in half (Fix the footer link, Check-in).
- user: Very short entries are covered by the next one, which slices through their text (Fix the footer link, Check-in).
### b-impeccable
- access: Tiny + add targets in day headers, and a cramped phone toolbar with a clipped fourth day and 'W..'/'B..' project stubs.
- access: The add '+' in day headers is tiny and faint, a small hard-to-see target (image 1).
- access: Week and day views give no start or end times, and the '+' targets are tiny and faint (images 1, 4).
- access: Short entries show neither time nor duration (image 4).
- access: Phone view slices the next day column mid-text and its '+' and zoom targets are tiny (image 7).
- access: Entries under about 30 minutes show no duration or time, even in the day view where there is ample width.
- access: Narrow overlapping tiles lose their duration and project ('Hom... build', 'Revi... thread').
- access: Short entries show no duration, and the phone view cuts off a partial day column.
- lead: Overlapping entries show no duration, and the '1 earlier' and '1 later' pills sit under Sunday, far from the day they concern.
- lead: Narrow overlapping entries drop the duration entirely and hyphenate titles into tall stacks.
- lead: Short entries and narrow overlaps show no duration at all, even in the day view where there is ample width.
- lead: Short entries and narrow overlaps show no duration, even in the wide day view.
- lead: Narrow overlapping entries show no duration, and 'Quarterly data pass' has its text oddly pushed down inside the block.
- lead: Entries under about 40 minutes show no duration, even in the full-width day view.
- lead: Narrow overlapping entries and short entries show no duration at all.
- lead: Short and overlapping entries show no duration, even with a full-width row free in day view.
- user: Overlapping and short entries show no duration, even in the day view where there is plenty of room.
- user: Narrow overlapping entries show no duration at all, and the 1 earlier/1 later pills sit under Sunday, far from the day they concern.
- user: Short entries show no duration, even in the wide day view.
- user: Short and overlapping entries show no duration, even in the wide day view.
- user: Overlapping entries show no duration, only a name broken over several lines.
- user: Short entries show no duration at all, even in the day view with a full row of empty space.
- user: Overlapping and short entries show no duration.
- user: Short and overlapping entries show no duration, even in the day view where there is plenty of room.
### c-library
- access: The End time field overflows the add-entry dialog and is cut off.
- access: The End time field overflows the add-entry dialog, and words break mid-word in narrow blocks.
- access: Add entry dialog overflows: the End field is cut at the right edge (image 8).
- access: Add entry dialog clips the End time field (image 8).
- access: Short entries show no duration or time, even in the wide day view (image 4).
- access: Short entries in day view show only a name, no duration (image 4).
- access: The Add entry dialog cuts off the End time field at its right edge.
- access: The Add entry dialog cuts off the End time field.
- lead: The End time field overflows and is cut by the edge of the Add entry dialog.
- lead: The End time field is cut off by the edge of the Add entry dialog.
- lead: The End time field is cut off by the edge of the add-entry dialog.
- lead: The End time field is cut off by the edge of the add-entry dialog.
- lead: The End time field is cut off by the edge of the Add entry dialog.
- lead: The End time field is cut off by the edge of the Add entry dialog.
- lead: The End time field in the add dialog is cut off by the dialog edge.
- lead: The End time field in the add dialog runs off the dialog edge.
- user: The End field in the add dialog is cut off at the edge and there is no duration field.
- user: The End field in the add dialog is cut off, and short entries never show their duration.
- user: The Add entry dialog clips the End time field and shows no duration.
- user: The Add entry dialog clips the End time field and shows no duration.
- user: The End field is cut off by the edge of the add dialog, and no duration is shown there.
- user: The End field is cut off by the edge of the add dialog, and no duration is shown there.
- user: The add-entry dialog cuts off the End field and shows no duration.
- user: The add-entry dialog cuts off the End field and gives no duration.
### d-critic
- access: The bottom of the day is cut off and dashed half-hour lines plus large + buttons add clutter.
- access: Bottom of the day cut off and heavy truncation in narrow blocks.
- access: On the phone a real entry is hidden behind a blank '+1' box (image 7).
- access: On the phone an entry is replaced by an unlabelled '+1' box (image 7).
- access: Heavy boxed '+' buttons and extra bands crowd the header, and the 7 AM label and last entry are clipped under its edges (images 3, 4).
- access: Short entries show no duration in day view, and the header is crowded with boxed buttons (images 1, 4).
- access: On the phone a normal 1:15 entry is reduced to a blank '+1' box, and grid content is clipped at the top and bottom.
- access: On the phone a real entry is hidden behind an unlabeled '+1' box.
- lead: Seven boxed plus buttons dominate the header, and on the phone an ordinary overlap collapses to an anonymous '+1'.
- lead: Seven boxed plus buttons and extra bands clutter the grid, and on the phone an entry is reduced to '+1'.
- lead: Seven bordered + buttons in the day headers compete with the totals, and on the phone one touches today's date badge.
- lead: Seven bordered + buttons clutter the day headers and crowd the date on the phone.
- lead: Seven boxed plus buttons clutter the day headers, and the last visible entry is sliced at the fold.
- lead: Seven boxed plus buttons clutter the day headers, and the last visible entry is sliced at the fold.
- lead: Boxed + buttons in every day header crowd the dates and overlap the today pill on phone.
- lead: Heavy + buttons in each day header add noise and crowd the date on phone.
- user: Boxed plus buttons in every day header and a footer strip take attention and space, so the 6 PM entry is cut off.
- user: Short entries show no duration even in the day view, and boxed plus buttons clutter every day header.
- user: Boxed + buttons in every day header and reserved strips add clutter and push the last evening entry out of view.
- user: In the day view short entries have no duration, and the header is crowded with + buttons.
- user: Boxed plus buttons on every day and an entry hidden behind +1 on the phone.
- user: Short entries show no duration, even in the day view with a whole row free.
- user: Heavy + buttons in every header plus half-hour lines clutter the grid, and the phone hides a single overlap behind '+1'.
- user: The boxed + buttons and half-hour lines add clutter, and the visible day is shorter.

## Two facts next to this
- The critic in arm d asked for bigger add buttons ("a visible button of at least 32 px next to the day name") and for a real entry plus a "+2" chip; in round 2 it suggested an "opaque strip" for the cues. The blind judges name the boxed "+" buttons, the strip and the "+1" box as this design's main flaws.
- The End field that runs out of the add dialog (c) and the text sliced in half (a) are visible in the builders' own captures. Their self-review didn't report them, and no automatic gate looks for them.