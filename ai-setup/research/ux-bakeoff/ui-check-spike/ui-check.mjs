// Spike. Runs in the page: for each expected item, is it drawn, is its first text line readable, can it be clicked?
export const inspect = async ({ ids, attr }) => {
 const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
 const one = (id, block) => {
  const el = [...document.querySelectorAll(`[${attr}="${CSS.escape(id)}"]`)].find((e) => e.getBoundingClientRect().width > 1 && e.checkVisibility({ opacityProperty: true, visibilityProperty: true }));
  if (!el) return { id, problem: "missing" };
  const own = (x, y) => { const t = document.elementFromPoint(x, y); return !!t && el.contains(t); };
  const what = (x, y) => { const t = document.elementFromPoint(x, y); return t?.closest(`[${attr}]`)?.getAttribute(attr) ?? t?.closest("[data-testid]")?.getAttribute("data-testid") ?? t?.tagName ?? "nothing"; };
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const lines = [];
  for (let n; (n = walker.nextNode()); ) {
    if (!n.textContent.trim() || !n.parentElement.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const r = document.createRange(); r.selectNodeContents(n);
    let clip = { top: -1e9, bottom: 1e9, left: -1e9, right: 1e9 };
    for (let up = n.parentElement; up; up = up === el ? null : up.parentElement) if (getComputedStyle(up).overflow !== "visible") { const b = up.getBoundingClientRect(); clip = { top: Math.max(clip.top, b.top), bottom: Math.min(clip.bottom, b.bottom), left: Math.max(clip.left, b.left), right: Math.min(clip.right, b.right) }; }
    if (clip.right - clip.left <= 1 || clip.bottom - clip.top <= 1) continue;
    for (const l of r.getClientRects()) if (l.width >= 2) lines.push({ l, clip, text: n.textContent.trim() });
  }
  if (!lines.length) return { id, problem: "no visible text" };
  // The glyphs fill about the middle 70% of a line box.
  const sliced = [];
  for (const { l, clip, text } of lines) {
    const pad = l.height * 0.15, top = l.top + pad, bottom = l.bottom - pad;
    if (top >= clip.bottom || bottom <= clip.top) continue; // wholly hidden line: not half a line
    if (l.left >= clip.right - 1 || l.right <= clip.left + 1) continue; // past the ellipsis: shortened, not sliced
    if (bottom > clip.bottom + 1 || top < clip.top - 1) { sliced.push(`${text} (cut by its box)`); continue; }
    const right = Math.min(l.right, clip.right), left = Math.max(l.left, clip.left);
    for (const fx of [0.15, 0.5, 0.85]) for (const y of [top + 1, (top + bottom) / 2, bottom - 1]) {
      const x = left + (right - left) * fx;
      if (y < 0 || y > innerHeight || x < 0 || x > innerWidth) continue;
      if (!own(x, y)) { sliced.push(`${text} (under ${what(x, y)})`); break; }
    }
  }
  const f = lines[0];
  const firstHidden = f.l.top + f.l.height * 0.15 >= f.clip.bottom;
  const b = el.getBoundingClientRect();
  let hits = 0; for (const fx of [0.1, 0.3, 0.5, 0.7, 0.9]) for (const fy of [0.1, 0.3, 0.5, 0.7, 0.9]) hits += own(b.left + b.width * fx, b.top + b.height * fy);
  const p = []; if (firstHidden) p.push("name hidden"); if (sliced.length) p.push("sliced: " + [...new Set(sliced)].join("; ")); if (hits < 13) p.push(`only ${Math.round(hits / 25 * 100)}% clickable`);
  return { id, problem: p.join(" | ") || null };
 };
 const out = [];
 for (const id of ids) {
  let r;
  for (const block of ["center", "start", "end"]) {
    const el = [...document.querySelectorAll(`[${attr}="${CSS.escape(id)}"]`)].find((e) => e.getBoundingClientRect().width > 1);
    el?.scrollIntoView({ block, inline: "center", behavior: "instant" }); if (el) await frame();
    const now = one(id); r ??= now; if (!now.problem) { r = now; break; } if (!el) break;
  }
  out.push(r);
 }
 return out;
};
// Controls that stick out of the open dialog, and boxes in it that scroll sideways (overflow-y: auto also makes the browser compute overflow-x: auto).
export const outside = async (selector) => {
  const roots = [...document.querySelectorAll(selector)].filter((d) => d.checkVisibility());
  await Promise.all(roots.flatMap((d) => d.getAnimations({ subtree: true })).filter((a) => a.effect.getComputedTiming().endTime !== Infinity).map((a) => a.finished.catch(() => {})));
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const name = (c) => c.getAttribute("aria-label") ?? c.labels?.[0]?.textContent ?? (c.textContent.trim() || c.tagName);
  const controls = roots.flatMap((d) => [...d.querySelectorAll("a[href],button,input:not([type=hidden]),select,textarea,[role=button],[role=gridcell]")].filter((c) => c.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && c.getBoundingClientRect().width > 1).map((c) => [d, c]));
  if (!controls.length) return ["NOTHING TO CHECK"];
  return controls.filter(([d, c]) => {
    const D = d.getBoundingClientRect(), b = c.getBoundingClientRect(); let L = Math.max(0, D.left), R = Math.min(innerWidth, D.right);
    for (let up = c.parentElement; up && up !== d; up = up.parentElement) if (getComputedStyle(up).overflowX !== "visible" && !up.hasAttribute("data-scroll-x")) { const u = up.getBoundingClientRect(); L = Math.max(L, u.left); R = Math.min(R, u.right); }
    return b.left < L - 1 || b.right > R + 1;
  }).map(([, c]) => name(c));
};
