// The check's own proof, on plain HTML with another ID attribute (data-row): each rule has a page that must fail with
// exactly that message and a page that must pass. A false alarm or a missed bug gets a page here before the rule changes.
import type { Page } from "@playwright/test";
import { checkContained, checkItems, type Item, type Options } from "./ui-check";
import { routeProblems } from "./routes";
import { runPlanted, runScene, type Scene, shortestItemDialog } from "./run-scenes";

export type Case = { name: string; html: string; run(page: Page): Promise<string[]>; expected: string[] };

const alpha: Item = { id: "a", name: "Alpha" };
const bravo: Item = { id: "b", name: "Bravo" };
const groups = { groups: "[data-group]", groupPanel: "[data-panel]" };

const row = (id: string, text: string, style = "") => `<div data-row="${id}" style="position:relative;width:200px;height:24px;line-height:16px;font-size:12px;margin:8px;${style}">${text}</div>`;
const over = (style: string, attrs = "") => `<div ${attrs} style="position:absolute;background:#ccc;${style}"></div>`;
const page = (body: string) => `<!doctype html><body style="margin:0;font-family:sans-serif">${body}`;

/** A "+1" button that opens a panel; Escape closes it. */
const group = (panel: string, cover = "") => `<button data-group onclick="document.querySelector('[data-panel]').hidden=false">+1</button>${cover}
  <div data-panel hidden style="width:300px">${panel}</div><script>addEventListener("keydown",(e)=>{if(e.key==="Escape")document.querySelector("[data-panel]").hidden=true})</script>`;
const listed = (text: string) => `<button style="display:block"><span>${text}</span></button>`;
/** A box of this size and overflow around `body`. */
const box = (style: string, body: string) => `<div style="position:relative;${style}">${body}</div>`;
const shortened = "overflow:hidden;white-space:nowrap;text-overflow:ellipsis";
const hiddenName = [{ ...bravo, mayGroup: true }];
const truncated = `<div style="${shortened}">Alpha</div>`;
/** An item taller than the box it scrolls in, inside a card that hides its overflow. */
const tallInCard = (body: string, after = "") => box("height:300px;overflow:hidden", box("height:300px;overflow:auto", row("a", body, "height:900px;margin:0") + after));
const inGroup = (what: string) => [`case: Bravo: only inside a group, and in it: ${what}`];

/** The message of the error `run` throws: "nothing to check" must never read as a pass. */
const thrown = (run: Promise<unknown>) => run.then(() => ["no error"], (e: Error) => [e.message]);

const items = (name: string, html: string, list: Item[], expected: string[], extra: Partial<Options> = {}): Case => ({
  name,
  html: page(html),
  run: (p) => checkItems(p, "case", { itemAttr: "data-row", items: list, ...extra }),
  expected,
});
const dialog = (name: string, body: string, expected: string[]): Case => ({
  name,
  html: page(`<div role="dialog" style="width:300px;border:1px solid">${body}</div>`),
  run: (p) => checkContained(p, "case", "[role=dialog]"),
  expected,
});
const nothing = (name: string, body: string, expected: string): Case => ({
  name,
  html: page(body),
  run: (p) => thrown(checkContained(p, "case", "[role=dialog]")),
  expected: [expected],
});

const scene = (html: string, dialogs: Scene["dialogs"] = []): Scene => ({ name: "plain", path: `data:text/html,${encodeURIComponent(page(html))}`, items: [alpha, bravo], dialogs });
/** Clicking an item fills the dialog with what `opens` says for it; "" opens nothing. */
const clickable = (opens: Record<string, string>) => `${row("a", "Alpha")}${row("b", "Bravo")}<style>@keyframes fade{from{opacity:0}}</style><div role="dialog" hidden style="animation:fade 300ms"><span></span><button>Done</button></div>
  <script>const d=document.querySelector("[role=dialog]"),names=${JSON.stringify(opens)};
  addEventListener("click",(e)=>{const n=names[e.target.closest("[data-row]")?.dataset.row];if(n){d.querySelector("span").textContent=n;d.hidden=false}});
  addEventListener("keydown",(e)=>{if(e.key==="Escape")d.hidden=true})</script>`;
const viaScene = (name: string, opens: Record<string, string>, expected: (size: string) => string[]): Case => ({
  name,
  html: "",
  async run(p) {
    const wait = 1000;
    const problems = await runScene(p, scene(clickable(opens), [shortestItemDialog("[role=dialog]", "data-row", [bravo, alpha], wait)]), { itemAttr: "data-row", wait });
    const { width, height } = p.viewportSize()!;
    return problems.map((m) => m.replace(`plain @ ${width}x${height}: `, ""));
  },
  expected: expected("item dialog"),
});

export const cases: Case[] = [
  items("drawn rows pass", row("a", "Alpha") + row("b", "Bravo"), [alpha, bravo], []),
  items("a row that isn't drawn", row("a", "Alpha"), [alpha, bravo], ["case: Bravo: not drawn and in no group"]),
  items("sliced by a neighbor", row("a", "Alpha", "height:80px;margin:0") + row("b", "Bravo", "position:absolute;top:10px;left:0;height:6px;width:200px;line-height:6px;font-size:6px;background:#ccc;margin:0"), [alpha, bravo], ['case: Alpha: text covered: "Alpha" by "Bravo"']),
  items("cut by its box", row("a", "Alpha", "height:10px;overflow:hidden"), [alpha], ['case: Alpha: text cut by its box: "Alpha"']),
  items("cut sideways without an ellipsis", row("a", "Alphabetical", "width:40px;overflow:hidden"), [alpha], ['case: Alpha: text cut by its box: "Alphabetical"']),
  items("shortened with an ellipsis passes", row("a", "Alpha and a much longer name", "width:60px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis"), [alpha], []),
  items("screen-reader text passes", row("a", 'Alpha<span style="position:absolute;width:1px;height:1px;overflow:hidden">and more</span>'), [alpha], []),
  items("name hidden", row("a", "Alpha", "padding-top:40px;box-sizing:border-box;overflow:hidden"), [alpha], ["case: Alpha: name hidden"]),
  items("a box inside the row is part of it", row("a", "Alpha" + over("left:70px;top:0;right:0;bottom:0")), [alpha], []),
  items("too little click area", row("a", "Alpha") + over("left:78px;top:8px;width:140px;height:24px"), [alpha], ["case: Alpha: only 40% clickable"]),
  items("every element of an item is checked", row("a", "Alpha") + row("a", "Alpha", "height:10px;overflow:hidden"), [alpha], ['case: Alpha: text cut by its box: "Alpha"']),
  items("a sticky header passes", `<div style="height:200px;overflow:auto"><div style="height:100px"></div><header style="position:sticky;top:0;height:150px;background:#000"></header>${row("a", "Alpha")}<div style="height:600px"></div></div>`, [alpha], []),
  items("a row further down a box that snaps sideways passes", box("height:100px;overflow:auto;scroll-snap-type:x mandatory", `<div style="height:200px;scroll-snap-align:start"></div>${row("a", "Alpha")}`), [alpha], []),
  items("a floating button that moves after a scroll passes", `<div style="height:1500px"></div>${row("a", "Alpha")}<div style="height:1500px"></div>
    <button style="position:fixed;left:0;right:0;top:0;height:100vh;opacity:.5">Add</button><script>addEventListener("scroll",()=>document.querySelector("button").style.display="none")</script>`, [alpha], []),
  items("a short row in a group passes", row("a", "Alpha") + group(listed("Bravo")), [alpha, { ...bravo, mayGroup: true }], [], groups),
  items("a long row beside another, only in a group", row("a", "Alpha") + group(listed("Bravo")), [alpha, bravo], ["case: Bravo: only inside a group, but it may not be grouped"], groups),
  items("a name that is only part of a longer text", group(listed("Bravo and Charlie")), [{ ...bravo, mayGroup: true }], ["case: Bravo: not drawn and in no group"], groups),
  items("a name the group cuts short", group('<button style="display:block"><span style="display:block;width:20px;overflow:hidden;text-overflow:ellipsis">Bravo</span></button>'), [{ ...bravo, mayGroup: true }], ["case: Bravo: only inside a group, and the group cuts its name short"], groups),
  items("missing from the opened group", group(listed("Charlie")), [{ ...bravo, mayGroup: true }], ["case: Bravo: not drawn and in no group"], groups),
  items("a group that can't be clicked", group(listed("Bravo"), over("left:0;top:0;width:200px;height:40px")), [{ ...bravo, mayGroup: true }], ['case: group "+1": can\'t be clicked, or opens nothing', "case: Bravo: not drawn and in no group"], { ...groups, wait: 500 }),
  // The "cover" closes the box: only the button is inside it.
  items("a group button that can't be scrolled to", `<div style="height:40px;overflow:hidden"><div style="height:100px"></div>${group(listed("Bravo"), "</div>")}`, hiddenName, ['case: group "+1": can\'t be clicked, or opens nothing', "case: Bravo: not drawn and in no group"], { ...groups, wait: 500 }),
  items("a control sticking out of a group", group(listed("Bravo") + '<button style="margin-left:290px">End</button>'), [{ ...bravo, mayGroup: true }], ['case: group "+1": "End" sticks out of [data-panel]'], groups),
  items("a box that can't be scrolled is not scrolled to reach a row", box("height:40px;overflow:hidden", row("a", "Alpha") + row("b", "Bravo")), [alpha, bravo], ["case: Bravo: name hidden; only 0% clickable"]),
  items("a row below the fold of a scrolling box passes", box("height:40px;overflow:auto", row("a", "Alpha") + row("b", "Bravo")), [alpha, bravo], []),
  items("a group row below a panel that doesn't scroll", group(box("height:100px;overflow:hidden", `<div style="height:120px"></div>${listed("Bravo")}`)), hiddenName, inGroup("name hidden"), groups),
  items("a group row below the window", group(`<p>Group</p><div style="position:fixed;top:100vh;left:0">${listed("Bravo")}</div>`), hiddenName, inGroup('text never in view: "Bravo"'), groups),
  items("a group row under another box", group(box("", listed("Bravo") + over("inset:0"))), hiddenName, inGroup('text covered: "Bravo" by "div"'), groups),
  items("a group row clipped away", group(box("clip-path:inset(0 0 100% 0)", listed("Bravo"))), hiddenName, inGroup('text covered: "Bravo" by "div"'), groups),
  items("a group row under a stretched link passes", group(`<style>#b{position:relative}#b::after{content:"";position:absolute;inset:0}</style><button id="b"><span>Bravo</span></button>`), hiddenName, [], groups),
  items("an inline name its group's button cuts short", group('<button style="display:block;width:20px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis"><span>Bravo</span></button>'), hiddenName, ["case: Bravo: only inside a group, and the group cuts its name short"], groups),
  items("a group row below the fold of a scrolling panel passes", group(box("height:40px;overflow:auto", `<div style="height:120px"></div>${listed("Bravo")}`)), hiddenName, [], groups),
  items("a covered name at the top of a row taller than its box", box("height:300px;overflow:auto", row("a", "Alpha", "height:900px;margin:0") + over("left:0;top:0;width:100px;height:20px")), [alpha], ['case: Alpha: text covered: "Alpha" by "div"']),
  items("a covered name at the start of a row wider than its box", box("width:300px;overflow:auto", box("width:1200px", row("a", "Alpha", "width:1200px;margin:0") + over("left:0;top:0;width:80px;height:24px"))), [alpha], ['case: Alpha: text covered: "Alpha" by "div"']),
  items("a tall row and a name wider than its box pass", box("height:100px;width:100px;overflow:auto", row("a", "Alpha", "height:900px;margin:0") + row("b", "Bravo and a name far wider than the box", "width:max-content;white-space:nowrap;margin:0")), [alpha, bravo], []),
  items("hidden screen-reader text before the name is not the name", row("a", '<span style="position:absolute;width:1px;height:1px;overflow:hidden">Entry</span><div style="margin-top:40px">Alpha</div>', "height:24px;overflow:hidden"), [alpha], ["case: Alpha: name hidden"]),
  items("a truncating name scrolled above the card around it passes", tallInCard(truncated), [alpha], []),
  items("that name covered, the line under it not", tallInCard(`${truncated}15 h`, over("left:0;top:0;width:100px;height:16px")), [alpha], ['case: Alpha: text covered: "Alpha" by "div"']),
  items("a truncating name above a box that doesn't scroll", box("height:300px;overflow:hidden", row("a", `${truncated}15 h`, "height:60px;margin:-20px 0 0")), [alpha], ["case: Alpha: name hidden"]),
  items("a value longer than its field", row("a", '<input value="Alphabetical" style="width:30px">'), [alpha], ['case: Alpha: text cut by its box: "Alphabetical"']),
  items("a value its field shortens with an ellipsis passes", row("a", '<input value="Alphabetical" style="width:30px;text-overflow:ellipsis">'), [alpha], []),
  items("an ellipsis on a flex box shortens nothing", row("a", "<span>Alphabetical</span>", `display:flex;width:50px;${shortened}`), [alpha], ['case: Alpha: text cut by its box: "Alphabetical"']),
  items("an ellipsis wider than the box around it", box("width:100px;overflow:hidden", row("a", "Alphabetical and a good deal more", `${shortened};width:130px;margin:0`)), [alpha], ['case: Alpha: text cut by its box: "Alphabetical and a good deal more"']),
  items("an inline part shortened by its block's ellipsis passes", row("a", "<span>Alphabetical and more</span>", `width:60px;${shortened}`), [alpha], []),
  items("a name in an input passes", row("a", '<input value="Alpha" style="width:150px">'), [alpha], []),
  { name: "no routes found", html: "", run: async () => routeProblems([], [{ path: "/a" }], {}, ["/a"]), expected: ["no routes found, so nothing was compared", "/a: required, but there is no such route"] },
  dialog("controls inside the dialog pass", "<button>Save</button>", []),
  dialog("a control sticking out of the dialog", '<button>Save</button><button style="margin-left:290px">End</button>', ['case: "End" sticks out of [role=dialog]']),
  dialog("a box that scrolls sideways", '<div style="width:100px;overflow-y:auto"><button style="margin-left:80px">End</button></div>', ['case: "End" sticks out of [role=dialog]']),
  dialog("a box marked data-scroll-x passes", '<div data-scroll-x style="width:100px;overflow-x:auto"><button style="margin-left:80px">End</button></div>', []),
  nothing("no open dialog", "<p>closed</p>", "case: nothing to check, no open dialog or popover matches [role=dialog]"),
  {
    name: "a dialog whose fade starts late is waited for",
    html: page(`<style>[data-before]{opacity:0}</style><div role="dialog" data-before style="width:300px;transition:opacity 200ms"><button>Done</button></div>
      <script>setTimeout(()=>document.querySelector("[role=dialog]").removeAttribute("data-before"),300)</script>`),
    run: (p) => checkContained(p, "case", "[role=dialog]"),
    expected: [],
  },
  nothing("a dialog that stays invisible", '<div role="dialog" style="opacity:0"><button>Done</button></div>', "case: nothing to check, [role=dialog] holds no visible control"),
  nothing("a dialog with no control", '<div role="dialog">Empty</div>', "case: nothing to check, [role=dialog] holds no visible control"),
  { name: "no items inserted", html: page(row("a", "Alpha")), run: (p) => thrown(checkItems(p, "case", { itemAttr: "data-row", items: [] })), expected: ["case: nothing to check, the scene lists no items"] },
  items("the ID attribute is gone", row("a", "Alpha") + row("b", "Bravo"), [alpha, bravo], ["case: Alpha: not drawn and in no group", "case: Bravo: not drawn and in no group"], { itemAttr: "data-gone" }),
  items("the page draws nothing", "", [alpha, bravo], ["case: Alpha: not drawn and in no group", "case: Bravo: not drawn and in no group"]),
  viaScene("the item's own dialog passes, read once it has faded in", { a: "Alpha", b: "Bravo" }, () => []),
  viaScene("clicking opens another item", { a: "Alpha", b: "Alpha" }, (d) => [`${d}: clicking "Bravo" opened something else`]),
  viaScene("clicking opens nothing", { a: "", b: "" }, (d) => [`${d}: clicking "Bravo" opened nothing`]),
  {
    name: "a planted box is reported, and nothing else",
    html: "",
    run: async (p) => (await runPlanted(p, scene(row("a", "Alpha") + row("b", "Bravo")), { itemAttr: "data-row" })).map((m) => m.replace(/^plain @ \d+x\d+: (\w+): .*/, "$1")),
    expected: ["Alpha"],
  },
];
