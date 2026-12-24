#!/usr/bin/env node
// Copy the captures into the page: screenshots as webp, flows as mp4. Usage: SHARP_FROM=<dir> media.mjs <captures> <page/media> <arm=short>...
import { copyFileSync, existsSync, mkdirSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
const sharp = createRequire(join(realpathSync(process.env.SHARP_FROM), "package.json"))("sharp");
const [cap, out, ...arms] = process.argv.slice(2);
const SHOTS = { week: "calendar-week-desktop-light", picker: "picker-open-desktop-light", busy: "held-week-desktop-light", packed: "held-dense-day-desktop-light", empty: "held-empty-week-desktop-light", short: "check-short-week-desktop-light", dark: "calendar-week-desktop-dark", phone: "calendar-week-mobile-light", phonepick: "picker-open-mobile-light", zoom: "zoom-min-desktop-light" };
const missing = [];
await Promise.all(arms.map(async (pair) => {
  const [arm, short] = pair.split("="); mkdirSync(join(out, short), { recursive: true });
  for (const [id, name] of Object.entries(SHOTS)) { const f = join(cap, arm, "screens", `${name}.png`); if (existsSync(f)) await sharp(f).webp({ quality: 88 }).toFile(join(out, short, `${id}.webp`)); else missing.push(`${short}/${id}`); }
  for (const f of ["F1", "F2", "F3", "F4", "F5"]) { const src = join(cap, arm, "flows", `${f}.mp4`); if (existsSync(src)) copyFileSync(src, join(out, short, `${f}.mp4`)); else missing.push(`${short}/${f}`); }
}));
console.log(JSON.stringify(missing.sort()));
