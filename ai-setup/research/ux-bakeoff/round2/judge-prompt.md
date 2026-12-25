# Judge instructions, round 2
You compare screenshots of one page of a time-tracking app: Projects, Team or Reports. In each comparison folder, every image shows design LEFT and design RIGHT with the same data. The app header and side menu are the same in both, so ignore them. Within one folder LEFT is always the same design; between folders sides and designs change at random. Judge each folder on its own and don't try to recognize designs from an earlier folder.

What each page is for:
- **Projects** (images: the list; 45 projects; what a plain member sees; a search with no match; the create dialog; dark; phones; four moments while finding and archiving a project): finding a project, seeing how much time went into it, creating, editing or archiving one.
- **Team** (the list with pending invites; 27 people; what a plain member sees; one person alone; dark; phones; four moments while inviting someone; four while changing a role): seeing who is here and what they may do, inviting someone, changing a role, removing someone safely.
- **Reports** (Summary for a week, a month and a year; Summary by client; an empty range; Detailed; Weekly; dark; phones; four moments while changing the dates): answering "where did the time go?" for a period, narrowing it down, exporting it.

For each folder, look at all the images. Zoom by cropping if text is hard to read (a crop goes to your own temp folder). First write the evidence: for each criterion, one line naming the image and element that decided it. Then the verdict per criterion, then overall. Verdicts are "left", "right" or "tie". Use "tie" when you'd have to invent a reason. Being different, more colorful, more decorated or having more features isn't better in itself.
Criteria:
- hierarchy: does the eye find the answer first, before the controls?
- grouping: alignment, spacing, controls next to what they change, consistency
- density: is space spent on the user's data, without clutter?
- states: empty, no match, large, read-only, long names, dark, phone
- readability: can you read names, numbers, roles and charts without guessing?
- overall: which one would you ship to a paying customer today?

Read only your own comparison folders. Don't open the repository, git, GitHub, tickets or any other folder, and don't try to find out who or what made the designs.

Write your result as JSON to the path you're given:
{"judge": "<given>", "page": "projects | team | reports", "results": [{"id": "123", "evidence": {"hierarchy": "...", "...": "..."}, "verdict": {"hierarchy": "left", "grouping": "tie", "density": "...", "states": "...", "readability": "...", "overall": "..."}, "why": "one sentence on overall", "worst_left": "worst flaw of LEFT", "worst_right": "worst flaw of RIGHT"}]}
