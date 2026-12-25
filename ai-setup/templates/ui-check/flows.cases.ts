// The proof of flows.ts, on plain HTML: each rule has pages that must fail with exactly that message and pages that
// must pass. A false alarm or a missed bug gets a page here before the rule changes.
import { type DraftFlow, draftFlow, type KeyboardFlow, keyboardFlow, runFlows } from "./flows";
import type { Case } from "./ui-check.cases";

const html = (body: string) => `<!doctype html><body style="margin:0;font-family:sans-serif">${body}`;

/** `#go` is used by keyboard; `js` is what that does. */
const keyboard = (name: string, body: string, js: string, expected: string[], extra: Partial<KeyboardFlow> = {}): Case => ({
  name,
  html: html(`${body}<script>{const $=(s)=>document.querySelector(s);const go=$("#go");if(go)go.addEventListener("click",()=>{${js}})}</script>`),
  run: (page) => keyboardFlow(page, { name: "case", control: "#go", wait: 3000, ...extra }),
  expected,
});
const two = '<button id="go">Delete</button> <button id="next">Next</button>';
const lost = (where: string, control = "Delete") => [`case: after Enter on "${control}", focus is ${where}`];

const menu = `<button id="menu" onclick="document.querySelector('#items').hidden=false;document.querySelector('#go').focus()">More</button>
  <div id="items" hidden><button id="go">Archive</button></div>`;
const shadow = `<div id="host"></div><script>{const root=document.querySelector("#host").attachShadow({mode:"open"});
  root.innerHTML='<button id="go">Delete</button><button id="other">Other</button>';
  root.querySelector("#go").onclick=(e)=>{root.querySelector("#other").focus();e.target.remove()}}</script>`;

/** `#open` opens a dialog with the field `#f` and a hidden question `#q`; `escape` is what Escape does there. */
const draft = (name: string, escape: string, expected: string[], extra: Partial<DraftFlow> = {}, field = '<input id="f">'): Case => ({
  name,
  html: html(`<button id="open">Add</button><button id="idle">Idle</button>
    <div role="dialog" id="d" hidden><div id="form">${field}<div id="pop" hidden>Suggestions</div><button>Save</button></div>
      <div id="inline" hidden>Discard your text?<button>Discard</button></div></div>
    <div role="alertdialog" id="q" hidden>Discard your text?<button>Discard</button></div>
    <script>{const [open,d,f,q,pop,form,inline]=["#open","#d","#f","#q","#pop","#form","#inline"].map((s)=>document.querySelector(s));
    open.onclick=()=>d.hidden=false;f?.addEventListener("input",()=>pop.hidden=false);
    addEventListener("keydown",(e)=>{if(e.key!=="Escape")return;${escape}})}</script>`),
  run: (page) => draftFlow(page, { name: "case", open: "#open", field: "#f", text: "Lunch with the team", wait: 3000, ...extra }),
  expected,
});
const ask = "if(q.hidden){if(f.value)q.hidden=false;else d.hidden=true}else q.hidden=true";
const dropped = ["case: Escape dropped the text typed in #f without asking"];
const droppedSecond = ["case: a second Escape dropped the text typed in #f without asking"];

/** The button's answer arrives after `ms`; `before` runs at the press, `after` two frames after the answer (or later). */
const answered = (name: string, ms: number, before: string, after: string, expected: string[]): Case => {
  const url = "https://late.test/answer";
  const drawn = `requestAnimationFrame(()=>requestAnimationFrame(()=>{${after}}))`;
  const base = keyboard(`${name}, answered after ${ms} ms`, two, `${before};fetch("${url}").then(()=>{${drawn}})`, expected);
  return {
    ...base,
    async run(page) {
      await page.route(url, async (route) => {
        await new Promise((done) => setTimeout(done, ms));
        await route.fulfill({ body: "", headers: { "access-control-allow-origin": "*" } });
      });
      return base.run(page).finally(() => page.unroute(url));
    },
  };
};
const moveOn = '$("#next").focus();go.remove()';

const listed = (body: string) => `data:text/html,${encodeURIComponent(html(body))}`;
const thrown = (run: Promise<unknown>) => run.then(() => ["no error"], (e: Error) => [e.message]);

export const cases: Case[] = [
  keyboard("focus is lost with the control that removes itself", two, "go.remove()", lost("on the page body")),
  keyboard("focus is lost later, when an answer arrives", two, "setTimeout(()=>go.remove(),300)", lost("on the page body")),
  ...[450, 495, 510, 950, 995, 1010].map((ms) => answered("a neighbor takes focus once the answer is drawn", ms, "go.disabled=true", moveOn, [])),
  ...[495, 995].map((ms) => answered("focus is lost once the answer is drawn", ms, "", "go.remove()", lost("on the page body"))),
  answered("a neighbor takes focus well after the answer passes", 300, "go.hidden=true", `setTimeout(()=>{${moveOn}},800)`, []),
  keyboard("focus ends on a transparent element", `${two}<div style="opacity:0"><button id="old">Old</button></div>`, '$("#old").focus();go.remove()', lost('on <button> "Old", which can\'t be seen')),
  keyboard("focus ends outside the page", `${two}<button id="far" style="position:absolute;left:-9999px">Far</button>`, '$("#far").focus()', lost('on <button> "Far", which is outside the page')),
  keyboard("focus moved to the neighbor a frame later passes", two, 'requestAnimationFrame(()=>requestAnimationFrame(()=>{$("#next").focus();go.remove()}))', []),
  keyboard("focus moved to the neighbor after a fade passes", two, 'go.animate([{opacity:1},{opacity:0}],400).onfinish=()=>{$("#next").focus();go.remove()}', []),
  keyboard("a menu that returns focus to its button passes", menu, '$("#items").hidden=true;$("#menu").focus()', [], { before: (page) => page.click("#menu") }),
  keyboard("focus inside a shadow root passes", shadow, "", []),
  keyboard("focus moved into a frame passes", `${two}<iframe srcdoc="<button>In</button>"></iframe>`, '$("iframe").contentDocument.querySelector("button").focus();go.remove()', []),
  keyboard("a native select keeps focus", '<select id="go"><option>One</option><option>Two</option></select>', "", []),
  keyboard("a visually hidden checkbox with a visible label passes", '<label><input id="go" type="checkbox" style="position:absolute;width:1px;height:1px;opacity:0">Billable</label>', "", []),
  keyboard("a button scrolled out of its box passes", `<button id="go">Jump</button><div style="height:40px;overflow:auto"><div style="height:200px"></div><button id="low">Low</button></div>`, '$("#low").focus({preventScroll:true})', []),
  keyboard("a transparent field over its own look passes", `${two}<span>Pick</span><input id="file" type="file" style="opacity:0">`, '$("#file").focus();go.remove()', []),
  keyboard("a control that loads the page anew", two, "location.reload()", ['case: after Enter on "Delete", the page loaded anew, so focus starts over at the top']),
  keyboard("a control the keyboard can't reach", '<div id="go">Row</div>', "", ['case: "Row" can\'t take keyboard focus']),
  keyboard("no such control", "<p>Empty</p>", "", ["case: nothing to check, no visible control matches #go"]),
  draft("Escape closes the dialog and drops the text", "d.hidden=true", dropped),
  draft("Escape clears the field", 'f.value=""', dropped),
  draft("Escape closes the dialog after a fade", "d.animate([{opacity:1},{opacity:0}],400).onfinish=()=>d.hidden=true", dropped),
  draft("Escape closes the dialog a moment later", "setTimeout(()=>d.hidden=true,300)", dropped),
  draft("Escape does nothing while there is text", "if(!f.value)d.hidden=true", []),
  draft("Escape asks, and a second Escape closes only the question", ask, []),
  draft("a question in place of the form passes", "form.hidden=!form.hidden;inline.hidden=!inline.hidden", []),
  draft("the browser's own question passes", 'if(confirm("Discard?"))d.hidden=true', []),
  draft("the browser's own question, then closing anyway", 'confirm("Sure?");d.hidden=true', ["case: Escape asked a question, and then dropped the text typed in #f"]),
  draft("a second Escape on the question drops the text", "if(q.hidden)q.hidden=false;else{q.hidden=true;d.hidden=true}", ["case: Escape asked a question, and a second Escape dropped the text typed in #f"]),
  draft("a second Escape leaves the question up", "q.hidden=false", ["case: Escape asked a question, and a second Escape doesn't close it"]),
  draft("the first Escape closes suggestions, the next one asks", `if(!pop.hidden){pop.hidden=true;return}${ask}`, []),
  draft("the first Escape closes suggestions, the next one drops the text", "if(!pop.hidden){pop.hidden=true;return}d.hidden=true", droppedSecond),
  draft("a choice in a native select survives the question", ask, [], { text: "Two" }, '<select id="f"><option value="">None</option><option value="2">Two</option></select>'),
  draft("a form that loads after the dialog opened passes", "", [], {}, `<input id="f"><script>addEventListener("click",()=>setTimeout(()=>document.querySelector("#f").value="Loaded",200),{once:true})</script>`),
  draft("a field that reformats what was typed passes", "", [], {}, '<input id="f" oninput="setTimeout(()=>this.value=this.value.toUpperCase(),200)">'),
  draft("a prefilled field that refuses the text", "", ['case: nothing to check, #f doesn\'t take the text "Lunch with the team"'], {}, '<input id="f" value="Old" oninput="this.value=\'Old\'">'),
  draft("a control that opens nothing", "", ["case: nothing to check, no visible control matches #none"], { open: "#none" }),
  draft("a control that opens no dialog", "", ["case: nothing to check, #idle opens no dialog"], { open: "#idle" }),
  draft("no such field", "", ["case: nothing to check, no field in the dialog matches #gone"], { field: "#gone" }),
  draft("a field that can't be typed into", "", ['case: nothing to check, #f doesn\'t take the text "Lunch with the team"'], {}, '<input id="f" type="number">'),
  { name: "an empty list of flows", html: "", run: (page) => thrown(runFlows(page, [])), expected: ["nothing to check, no flows are listed"] },
  {
    name: "each listed flow is opened and run",
    html: "",
    run: (page) => runFlows(page, [
      { name: "delete", path: listed('<button id="go" onclick="this.remove()">Delete</button>'), control: "#go" },
      { name: "add", path: listed('<button id="open" onclick="d.showModal()">Add</button><dialog id="d"><input id="f"></dialog>'), open: "#open", field: "#f", text: "Lunch" },
    ]),
    expected: ['delete: after Enter on "Delete", focus is on the page body', "add: Escape dropped the text typed in #f without asking"],
  },
];
