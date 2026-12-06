import type { ElementHandle, Frame, Locator, Page } from "@playwright/test";

/**
 * Default-deny for field values. hg prints the value of an `input`, `textarea`, `select` or contenteditable only when
 * the field's exact accessible name and its type match one of these entries, and only in text: screenshots mask every
 * field (`screenshotMasks`). Every other value prints as `***` in snapshots (stdout and --path files), and is scrubbed wherever else it would appear in the
 * output (a value typed with `fill`, and the page's current values after each step). Keep this list short:
 * add a field only when a recipe has to read its value and the field can never hold a secret.
 */
export const READABLE_FIELDS = [
  { name: "Description", types: ["text"] },
  { name: "Search clients", types: ["search"] },
  { name: "Search projects", types: ["search"] },
  { name: "Search tags", types: ["search"] },
  { name: "New client name", types: ["text"] },
  { name: "Client name", types: ["text"] },
  { name: "New tag name", types: ["text"] },
  { name: "Tag name", types: ["text"] },
  { name: "Project name", types: ["text"] },
  { name: "Workspace name", types: ["text"] },
  { name: "Name", types: ["text"] },
  { name: "Your name", types: ["text"] },
  { name: "Email", types: ["email", "text"] },
  { name: "Add new member", types: ["email"] },
  { name: "Start time", types: ["datetime-local"] },
  { name: "Time zone", types: ["select-one"] },
] as const satisfies readonly { name: string; types: readonly FieldType[] }[];

/** An input's `type` property, `textarea`, `select-one`/`select-multiple`, or `contenteditable`. */
export type FieldType =
  | "text" | "search" | "email" | "tel" | "url" | "number" | "date" | "datetime-local" | "time" | "month" | "week"
  | "textarea" | "select-one" | "select-multiple";

type ValueRole = "textbox" | "searchbox" | "spinbutton" | "combobox" | "listbox";

/** The role Playwright gives a field of this type, and so the role its snapshot line starts with. */
export function roleOf(type: FieldType): ValueRole {
  switch (type) {
    case "search":
      return "searchbox";
    case "number":
      return "spinbutton";
    case "select-one":
      return "combobox";
    case "select-multiple":
      return "listbox";
    default:
      return "textbox";
  }
}

/** For the help text: one line per readable field. */
export function readableFieldsHelp(): string[] {
  return READABLE_FIELDS.map((f) => `"${f.name}" (${f.types.join(" or ")})`);
}

const key = (role: string, name: string) => `${role}\u0000${name}`;

/** Snapshot roles that carry a value, inline (`- textbox "X": v`) or as children (`- text: v`, `- option "o" [selected]`). */
const FIELD_LINE = /^(\s*)- (textbox|searchbox|spinbutton|combobox|listbox|slider)(?: "((?:[^"\\]|\\.)*)")?((?: \[[^\]]*\])*):(?: (.*))?$/;

function indentOf(line: string) {
  return line.length - line.trimStart().length;
}

function parseName(raw: string | undefined): string {
  if (raw === undefined) return "";
  try {
    return JSON.parse(`"${raw}"`) as string;
  } catch {
    return raw;
  }
}

/**
 * Masks every field value an aria snapshot prints, except fields in `readable` (role + name → how many such fields on
 * the page passed the type check). A name that shows up more often in the snapshot than it passed the check is masked
 * everywhere, since the snapshot can't tell the fields apart.
 */
export function maskFieldValues(aria: string, readable: ReadonlyMap<string, number>): string {
  const lines = aria.split("\n");
  const seen = new Map<string, number>();
  for (const line of lines) {
    const m = FIELD_LINE.exec(line);
    if (m) seen.set(key(m[2], parseName(m[3])), (seen.get(key(m[2], parseName(m[3]))) ?? 0) + 1);
  }
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = FIELD_LINE.exec(lines[i]);
    if (!m) {
      out.push(lines[i]);
      continue;
    }
    const k = key(m[2], parseName(m[3]));
    if ((seen.get(k) ?? 0) <= (readable.get(k) ?? 0)) {
      out.push(lines[i]);
      continue;
    }
    const [, indent, role, rawName, attrs, value] = m;
    out.push(`${indent}- ${role}${rawName === undefined ? "" : ` "${rawName}"`}${attrs}:${value ? " ***" : ""}`);
    const depth = indent.length;
    while (i + 1 < lines.length && lines[i + 1].trim() !== "" && indentOf(lines[i + 1]) > depth) {
      const child = lines[++i];
      const trimmed = child.trimStart();
      if (!trimmed.startsWith("- ")) continue; // a block scalar's continuation: part of the value
      if (/^- text:/.test(trimmed)) out.push(`${child.slice(0, indentOf(child))}- text: ***`);
      else out.push(child.replace(/ \[selected\]/g, ""));
    }
  }
  return out.join("\n");
}

const FIELD_SELECTOR = "input, textarea, select, [contenteditable]";
const NO_VALUE = ["checkbox", "radio", "button", "submit", "reset", "image", "file", "hidden", "other"];

export type FieldScan = {
  /** Role + name → number of fields that passed the allowlist check; for `maskFieldValues`. */
  readable: Map<string, number>;
  /** The fields that passed, for checking a fill target. */
  allowed: ElementHandle[];
  /** Their values (a select's options are the page's own text, so not those): scrubbed from all output too. */
  scrub: string[];
};

async function scanFrame(frame: Frame, scan: FieldScan) {
  const groups = await Promise.all(
    READABLE_FIELDS.flatMap((f) => [...new Set(f.types.map(roleOf))].map((role) => ({ role, name: f.name, types: f.types as readonly string[] }))).map(async (g) => ({
      ...g,
      handles: await frame.getByRole(g.role, { name: g.name, exact: true }).elementHandles(),
    })),
  );
  const fields = frame.locator(FIELD_SELECTOR);
  const result = await fields.evaluateAll(
    (els, { groups, noValue }) => {
      // One expression, no named helper: tsx's keepNames would wrap a helper in __name, which the page doesn't have.
      const kinds = new Map<Node, string>(
        [...els, ...groups.flatMap((g) => g.handles)].map((el) => [
          el,
          el instanceof HTMLTextAreaElement
            ? "textarea"
            : el instanceof HTMLSelectElement || el instanceof HTMLInputElement
              ? el.type
              : el instanceof HTMLElement && el.isContentEditable
                ? "contenteditable"
                : "other",
        ]),
      );
      const ok = groups.map((g) => g.handles.every((el) => g.types.includes(kinds.get(el) ?? "other")));
      const allowed = new Set<Node>(groups.flatMap((g, i) => (ok[i] ? g.handles : [])));
      const shown: { index: number; scrub: string[] }[] = [];
      els.forEach((el, index) => {
        const k = kinds.get(el) ?? "other";
        if (noValue.includes(k) || allowed.has(el)) return;
        let scrub: string[] = [];
        if (k === "contenteditable") scrub = (el as HTMLElement).innerText.split("\n").map((s) => s.trim());
        else if (!(el instanceof HTMLSelectElement)) scrub = [(el as HTMLInputElement | HTMLTextAreaElement).value];
        shown.push({ index, scrub: scrub.filter(Boolean) });
      });
      return { ok, shown };
    },
    { groups: groups.map((g) => ({ types: g.types, handles: g.handles })), noValue: NO_VALUE },
  );
  groups.forEach((g, i) => {
    const k = key(g.role, g.name);
    const prior = scan.readable.get(k);
    if (prior === -1) return;
    if (!result.ok[i]) scan.readable.set(k, -1);
    else {
      scan.readable.set(k, (prior ?? 0) + g.handles.length);
      scan.allowed.push(...g.handles);
    }
  });
  for (const s of result.shown) {
    scan.scrub.push(...s.scrub);
  }
}

/** Applies the allowlist to every frame of the page. */
export async function scanFields(page: Page): Promise<FieldScan> {
  const scan: FieldScan = { readable: new Map(), allowed: [], scrub: [] };
  for (const frame of page.frames()) await scanFrame(frame, scan);
  for (const [k, n] of scan.readable) if (n < 0) scan.readable.set(k, 0);
  return scan;
}

/** Whether `field` is one of the fields the allowlist lets hg print (and so whether a value typed into it may be echoed). */
export async function isReadable(field: Locator, scan: FieldScan): Promise<boolean> {
  return field.evaluate((el, allowed) => allowed.includes(el), scan.allowed);
}

/**
 * Screenshots are default-deny with no allowlist: every field that can show a value and every frame is masked, always.
 * The allowlist above applies to text output only. A frame is masked as a whole, so nothing inside it is drawn.
 */
const SCREENSHOT_MASKS = [
  "input:not([type=checkbox i], [type=radio i], [type=button i], [type=submit i], [type=reset i], [type=image i], [type=hidden i])",
  "textarea",
  "select",
  "[contenteditable]:not([contenteditable=false i])",
  "iframe",
  "frame",
  "object",
  "embed",
].join(", ");

export async function screenshotMasks(page: Page): Promise<{ masks: Locator[]; count: number }> {
  const all = page.locator(SCREENSHOT_MASKS);
  return { masks: [all], count: await all.count() };
}
