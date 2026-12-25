---
paths: ["projects/hourglass/**/*.tsx", "projects/hourglass/**/*.jsx", "projects/hourglass/**/*.vue", "projects/hourglass/**/*.svelte", "projects/hourglass/**/*.html", "projects/hourglass/**/*.css"]
---
# UI (Hourglass): a (scene `x`) names the ticket `## Scenes` key that checks the line in the project's UI check
- A list has pages; search, filters, counts and export work on every row, not only the shown page. The export button says how many rows it exports. (scene `growth`)
- Creating is separate from reading: a button that opens a dialog. A failed save keeps what was typed (`flows.ts` of the UI check: Escape drops no typed text); a risky choice (a role) goes back to its safe default after success. (scene `refused`)
- One icon and one word per action on every page; deleting and revoking look different.
- A refused or lost answer is never shown as success. The client says "the person confirmed" only in answer to a question the server asked. (scene `refused`)
- Something in progress is never hidden in a group or behind "+N". (scene `in-progress`)
- After an action removes its own control, focus goes to a visible neighbor (`flows.ts` of the UI check: focus stays in sight). Tab order follows the order on screen. (scene `keyboard`)
- Colors that carry meaning reach 3:1 against their background in both themes, proved by a unit test on the tokens.
- On a phone, names wrap before they are cut; numbers and years are never cut. (scene `longest-text`)
