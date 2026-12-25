#!/usr/bin/env node
// Copy the round 2 captures into the scoreboard page. Usage: SHARP_FROM=<next package dir> media.mjs <captures> <page/media> <arm=short>...
import { copyFileSync, existsSync, mkdirSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
const sharp = createRequire(join(realpathSync(process.env.SHARP_FROM), "package.json"))("sharp");
const [cap, out, ...arms] = process.argv.slice(2);
const SHOTS = {
  "p-list": "projects-default-desktop-light", "p-many": "projects-large-desktop-light", "p-member": "projects-member-desktop-light", "p-nomatch": "projects-nomatch-desktop-light", "p-create": "projects-create-desktop-light", "p-dark": "projects-default-desktop-dark", "p-phone": "projects-default-mobile-light", "p-phonemany": "projects-large-mobile-light",
  "t-list": "team-default-desktop-light", "t-many": "team-large-desktop-light", "t-member": "team-member-desktop-light", "t-alone": "team-alone-desktop-light", "t-dark": "team-default-desktop-dark", "t-phone": "team-default-mobile-light", "t-phonemany": "team-large-mobile-light",
  "r-week": "summary-week-desktop-light", "r-month": "summary-month-desktop-light", "r-year": "summary-year-desktop-light", "r-client": "summary-client-user-desktop-light", "r-empty": "summary-empty-desktop-light", "r-detailed": "detailed-week-desktop-light", "r-weekly": "weekly-week-desktop-light", "r-dark": "summary-week-desktop-dark", "r-phone": "summary-week-mobile-light", "r-phonefilters": "summary-filters-mobile-light", "r-phonedetailed": "detailed-week-mobile-light", "r-phoneweekly": "weekly-week-mobile-light",
};
const missing = [];
await Promise.all(arms.map(async (pair) => {
  const [arm, short] = pair.split("="); mkdirSync(join(out, short), { recursive: true });
  for (const [id, name] of Object.entries(SHOTS)) { const f = join(cap, arm, "screens", `${name}.png`); if (existsSync(f)) await sharp(f).webp({ quality: 86 }).toFile(join(out, short, `${id}.webp`)); else missing.push(`${short}/${id}`); }
  for (const f of ["P1", "P2", "T1", "T2", "R1", "R2", "R3"]) { const src = join(cap, arm, "flows", `${f}.mp4`); if (existsSync(src)) copyFileSync(src, join(out, short, `${f}.mp4`)); else missing.push(`${short}/${f}`); }
}));
console.log(JSON.stringify(missing.sort()));
