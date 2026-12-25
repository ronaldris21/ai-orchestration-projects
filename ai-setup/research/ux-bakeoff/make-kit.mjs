#!/usr/bin/env node
// Build a blind judging kit: side-by-side sheets named only by a random number, and a key kept apart from them.
// Usage: make-kit.mjs <captures-dir> <kit-dir> <key-file> <arm>...   Reads only image and video files, so any framework works.
// KIT_SCENES=<json: { scenes: [[sheet, screen]], phone: [screen], strips: [[sheet, flow]] }>; without it, the calendar of round 1.
// SHARP_FROM=<package folder that can load sharp, for example node_modules/.pnpm/next@*/node_modules/next>  FFMPEG=<path>
import { execFileSync } from "node:child_process";
import { randomInt } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
const sharp = createRequire(join(realpathSync(process.env.SHARP_FROM), "package.json"))("sharp");
const [cap, kit, keyFile, ...arms] = process.argv.slice(2);
const FF = process.env.FFMPEG ?? "ffmpeg", PROBE = join(dirname(FF), "ffprobe");
const CALENDAR = {
  scenes: [["1-week", "calendar-week-desktop-light"], ["2-date-picker", "picker-open-desktop-light"], ["3-busy-week", "held-week-desktop-light"], ["4-packed-day", "held-dense-day-desktop-light"], ["5-empty-week", "held-empty-week-desktop-light"], ["6-week-dark", "calendar-week-desktop-dark"]],
  phone: ["calendar-week-mobile-light", "picker-open-mobile-light", "held-week-mobile-light", "held-dense-day-mobile-light"],
  strips: [["adding-an-entry", "F4"]],
};
const { scenes: SCENES, phone: PHONE, strips: STRIPS } = process.env.KIT_SCENES ? JSON.parse(readFileSync(process.env.KIT_SCENES, "utf8")) : CALENDAR;
const HEADER = 46, GRAY = "#787878";
const png = (w, h, bg) => sharp({ create: { width: w, height: h, channels: 3, background: bg } });
const size = async (b) => { const m = await sharp(b).metadata(); return [m.width, m.height]; };
async function place(w, h, bg, parts) { return png(w, h, bg).composite(parts).png().toBuffer(); }
// A planted defect on the first arm, in every image and video frame: all text and controls faded toward the page's own
// background, so body text falls below readable contrast (about 2.5:1) and nothing looks like a broken capture.
const KEEP = 0.6;
async function planted(input, phone, scale = 1) {
  const [w, h] = await size(input), left = phone ? 0 : Math.round(225 * scale), top = Math.round((HEADER + 11) * scale);
  const bg = [...await sharp(input).removeAlpha().extract({ left: left + 4, top: top + 4, width: 1, height: 1 }).raw().toBuffer()];
  const faded = await sharp(input).removeAlpha().extract({ left, top, width: w - left, height: h - top }).linear(bg.map(() => KEEP), bg.map((c) => c * (1 - KEEP))).png().toBuffer();
  return sharp(input).composite([{ input: faded, left, top }]).png().toBuffer();
}
async function image(arm, name) {
  const phone = name.includes("mobile"), file = `${cap}/${arm === "defect" ? arms[0] : arm}/screens/${name}.png`;
  if (!existsSync(file)) return png(phone ? 375 : 1440, phone ? 812 : 900, "#ffffff").png().toBuffer();
  return arm === "defect" ? planted(file, phone) : sharp(file).png().toBuffer();
}
async function row(images, gap = 10) {
  const sizes = await Promise.all(images.map(size)); let x = 0;
  const parts = images.map((input, i) => { const left = x; x += sizes[i][0] + gap; return { input, left, top: 0 }; });
  return place(x - gap, Math.max(...sizes.map((s) => s[1])), GRAY, parts);
}
async function strip(arm, flow, n = 4) {
  const src = `${cap}/${arm === "defect" ? arms[0] : arm}/flows/${flow}.mp4`;
  if (!existsSync(src)) return null;
  const length = Number(execFileSync(PROBE, ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", src]).toString());
  const f = Array.from({ length: n }, (_, i) => execFileSync(FF, ["-loglevel", "error", "-ss", String(length * (0.3 + (0.6 * i) / (n - 1))), "-i", src, "-frames:v", "1", "-vf", "scale=960:-2", "-f", "image2pipe", "-c:v", "png", "-"], { maxBuffer: 5e7 }));
  if (arm === "defect") for (const i of f.keys()) f[i] = await planted(f[i], false, 960 / 1440);
  const top = await row(f.slice(0, 2)), bottom = await row(f.slice(2)), [w, h] = await size(top);
  return place(w, h * 2 + 10, GRAY, [{ input: top, left: 0, top: 0 }, { input: bottom, left: 0, top: h + 10 }]);
}
async function pair(l, r, file) {
  const [lw, lh] = await size(l), [rw, rh] = await size(r), w = lw + rw + 40, label = (t, x) => `<text x="${x}" y="24" font-family="Helvetica" font-size="22" font-weight="bold" fill="white">${t}</text>`;
  const svg = Buffer.from(`<svg width="${w}" height="34">${label("LEFT", 10)}${label("RIGHT", lw + 50)}</svg>`);
  writeFileSync(file, await place(w, Math.max(lh, rh) + 34, GRAY, [{ input: svg, left: 0, top: 0 }, { input: l, left: 0, top: 34 }, { input: r, left: lw + 40, top: 34 }]));
}
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const pairs = shuffle(arms.flatMap((a, i) => arms.slice(i + 1).map((b) => (randomInt(2) ? [a, b] : [b, a]))));
const flip = ([a, b]) => [b, a], one = pairs.filter((_, i) => i % 2 === 0), two = pairs.filter((_, i) => i % 2);
const defect = ["defect", arms[0]], same = [arms[1], arms[1]], today = ["v0-baseline", arms[2]];
const batches = { batch1: [...one, defect, same], batch2: [...two, today], batch3: [...one.map(flip), flip(defect), same], batch4: [...two.map(flip), flip(today)] };
if (existsSync(kit) && readdirSync(kit).length) throw new Error(`${kit} is not empty`);
const ids = new Set(); while (ids.size < 60) ids.add(String(randomInt(100, 1000)));
const free = [...ids], key = {}, plan = {};
for (const [batch, list] of Object.entries(batches)) {
  plan[batch] = [];
  await Promise.all(shuffle([...list]).map(async ([l, r]) => {
    const id = free.pop(), dir = `${kit}/${id}`; key[id] = { left: l, right: r }; plan[batch].push(id); mkdirSync(dir, { recursive: true });
    for (const [name, scene] of SCENES) await pair(await image(l, scene), await image(r, scene), `${dir}/${name}.png`);
    await pair(await row(await Promise.all(PHONE.map((s) => image(l, s)))), await row(await Promise.all(PHONE.map((s) => image(r, s)))), `${dir}/${SCENES.length + 1}-phone.png`);
    for (const [n, [name, flow]] of STRIPS.entries()) {
      const a = await strip(l, flow), b = await strip(r, flow);
      if (a && b) await pair(a, b, `${dir}/${SCENES.length + 2 + n}-${name}.png`);
    }
  }));
}
mkdirSync(dirname(keyFile), { recursive: true });
writeFileSync(keyFile, JSON.stringify({ key, plan }, null, 1)); writeFileSync(`${kit}/batches.json`, JSON.stringify(plan, null, 1));
console.log(Object.fromEntries(Object.entries(plan).map(([k, v]) => [k, v.length])));
