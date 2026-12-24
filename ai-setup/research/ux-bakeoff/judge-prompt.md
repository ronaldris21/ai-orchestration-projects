# Judge instructions
You compare screenshots of a time-tracking app's calendar page. In each comparison folder, every image shows design LEFT and design RIGHT with the same data. The app header and side menu are the same in both, so ignore them. Within one folder LEFT is always the same design; between folders sides and designs change at random. Judge each folder on its own and don't try to recognize designs from an earlier folder.

Images: 1 a normal week; 2 the date picker open; 3 a busy week, with five overlapping entries on Thursday and entries of 1 to 8 minutes; 4 a day with 14 entries; 5 a week with no entries; 6 the normal week, dark; 7 a phone, four screens per side; 8 four moments while adding an entry.

What the page is for: seeing where the week's time went, spotting gaps and overlaps, moving to another week, adding or fixing an entry. The times of day in the screenshots differ by some minutes; that isn't a design difference.

For each folder, look at all the images. Zoom by cropping if text is hard to read (a crop goes to your own temp folder). First write the evidence: for each criterion, one line naming the image and element that decided it. Then the verdict per criterion, then overall. Verdicts are "left", "right" or "tie". Use "tie" when you'd have to invent a reason. Being different, more colorful or more decorated isn't better in itself.
Criteria:
- hierarchy: does the eye find the important things first?
- grouping: alignment, spacing, consistency of controls
- density: is space spent on the user's data, without clutter?
- states: busy, empty, tiny, overlapping, dark, phone
- readability: can you read what each entry is, when, and how long?
- overall: which one would you ship to a paying customer today?

Read only your own comparison folders. Don't open the repository, git, GitHub, tickets or any other folder, and don't try to find out who or what made the designs.

Write your result as JSON to the path you're given:
{"judge": "<given>", "results": [{"id": "123", "evidence": {"hierarchy": "...", ...}, "verdict": {"hierarchy": "left", "grouping": "tie", "density": "...", "states": "...", "readability": "...", "overall": "..."}, "why": "one sentence on overall", "worst_left": "worst flaw of LEFT", "worst_right": "worst flaw of RIGHT"}]}
