# ui-check: every seeded item can be found, read and clicked

For a screen that lists data. It starts from the rows the test inserted, so a screen can't hide or cover one and pass.
Copy `ui-check.ts`, `run-scenes.ts`, `routes.ts` and `ui-check.cases.ts` to `tests/e2e/ui-check/` without changes, and
mark in the app: `data-item-id` on each drawn item, `data-item-group` on a button that stands for several, and
`data-item-group-panel` on what it opens. A box that scrolls sideways on purpose gets `data-scroll-x`. Then write:

`tests/e2e/ui-check/scenes.ts`, the awkward rows (very short beside long, overlaps, many at once):
```ts
export const options = { itemAttr: "data-item-id", groups: "[data-item-group]", groupPanel: "[data-item-group-panel]" };
export const scenes = [{ name: "short beside long", path: "/orders?day=2026-03-09", rows: [/* what to insert; mayGroup per row */] }];
export const exempt = { "/settings": "lists no data" };
```
Give every row in a scene its own name. A route with a parameter (`/orders/[id]`) never matches a scene path: exempt it.

`tests/e2e/ui-check/ui-check.spec.ts`, at each viewport size (`seed` inserts with `returning id`):
```ts
const problems: string[] = [];
const seeded = await seed(scenes); // your insert: each scene with its items, and `shortestFirst`, the same sorted
for (const s of seeded) {
  const shortest = shortestItemDialog('[role="dialog"]', options.itemAttr, s.shortestFirst);
  problems.push(...(await runScene(page, { ...s, dialogs: [shortest] }, options))); // add every other dialog it opens
}
expect(problems).toEqual([]);
expect(await runPlanted(page, seeded[0]!, options)).toEqual([expect.stringContaining(`: ${seeded[0]!.items[0].name}: `)]);
for (const c of cases) { await page.setContent(c.html); expect(await c.run(page), c.name).toEqual(c.expected); }
```
`tests/unit/ui-check.test.ts`, so a new screen can't skip the decision:
```ts
expect(routeProblems(routesFoundInTheApp(), scenes, exempt, ["/orders"])).toEqual([]);
```
Also compare the copies with this folder, byte for byte. Prove it fails once: cover or hide a seeded item and run it.

It does not judge taste or contrast. It misses text under a layer with `pointer-events: none`, a name an ellipsis cuts
to a letter, a drawn item that shows another text than its name, an item nested in another that covers it, a textarea's
value running below it, and a scroll box only a few pixels high. A paused animation in a dialog hangs until the timeout. Hide screen-reader text as a 1 px box, not off screen.

## flows.ts: focus stays in sight, and Escape drops no draft
Copy `flows.ts` and `flows.cases.ts` too (run its `cases` the same way). A spec signs in, seeds, then lists the flows:
```ts
expect(await runFlows(page, [ // `control` is pressed with Enter (Space on a checkbox); `before` reaches it
  { name: "delete a row", path: "/orders", before: openRowMenu, control: '[role="menuitem"]:has-text("Delete")' },
  { name: "new order", path: "/orders", open: 'button:has-text("New order")', field: '[name="note"]', text: "by Friday" },
])).toEqual([]);
```
It reports focus left on the page body, unseen or off the page, and text Escape drops without a question (also a draft
saved for later: don't list that dialog). Not judged: Tab order, a risky choice kept after success, a refusal shown as
success (rules/ui.md). It misses focus lost over half a second after the page goes quiet (give `settled`) and lost
inside a frame. A paused fake clock hangs it.
