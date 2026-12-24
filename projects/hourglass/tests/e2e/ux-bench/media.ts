// Playwright's webm to an mp4 that plays in a browser and a GIF small enough for a PR body.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";

const FULL = "/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg";
export const FFMPEG = existsSync(FULL) ? FULL : "ffmpeg";

const GIF_LIMIT_BYTES = 8 * 1024 * 1024;
/** Tried in order until the GIF fits: never wider than 960 px or faster than 12 fps. */
const GIF_STEPS = [{ width: 960, fps: 12 }, { width: 720, fps: 12 }, { width: 640, fps: 8 }, { width: 480, fps: 6 }];

function ffmpeg(args: string[]) {
  const run = spawnSync(FFMPEG, ["-y", "-loglevel", "error", ...args], { encoding: "utf8" });
  if (run.status !== 0) throw new Error(`ffmpeg failed: ${run.error?.message ?? run.stderr}`);
}

export function toMp4(source: string, target: string) {
  ffmpeg(["-i", source, "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an", target]);
}

export function toGif(source: string, target: string) {
  for (const { width, fps } of GIF_STEPS) {
    const filter = `fps=${fps},scale='min(${width},iw)':-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse`;
    ffmpeg(["-i", source, "-vf", filter, target]);
    if (statSync(target).size <= GIF_LIMIT_BYTES) return;
  }
  throw new Error(`${target} is over 8 MB even at the smallest step`);
}

/** The revision of the ffmpeg build the installed Playwright records video with. */
function playwrightFfmpegRevision(): string {
  const from = (parent: string, id: string) => createRequire(parent).resolve(id);
  const core = dirname(from(from(from(import.meta.url, "@playwright/test/package.json"), "playwright/package.json"), "playwright-core/package.json"));
  const { browsers } = JSON.parse(readFileSync(join(core, "browsers.json"), "utf8")) as { browsers: { name: string; revision: string }[] };
  return browsers.find((b) => b.name === "ffmpeg")!.revision;
}

/**
 * Call before Playwright is imported. When the ffmpeg build the installed Playwright records with is not in the cache,
 * points Playwright at a temporary browsers folder where the system ffmpeg stands in for it, so nothing is downloaded.
 * Returns the cleanup.
 */
export function standInForPlaywrightFfmpeg(): () => void {
  const cache = process.env.PLAYWRIGHT_BROWSERS_PATH ?? join(homedir(), "Library", "Caches", "ms-playwright");
  const wanted = `ffmpeg-${playwrightFfmpegRevision()}`;
  const binary = `ffmpeg-${process.platform === "darwin" ? "mac" : "linux"}`;
  if (!existsSync(cache) || existsSync(join(cache, wanted, binary))) return () => {};
  const system = existsSync(FULL) ? FULL : spawnSync("which", ["ffmpeg"], { encoding: "utf8" }).stdout.trim();
  const folder = mkdtempSync(join(tmpdir(), "ux-bench-browsers-"));
  for (const entry of readdirSync(cache)) if (entry !== wanted) symlinkSync(join(cache, entry), join(folder, entry));
  mkdirSync(join(folder, wanted));
  symlinkSync(system, join(folder, wanted, binary));
  process.env.PLAYWRIGHT_BROWSERS_PATH = folder;
  console.log(`ux-bench: ${wanted} is not installed; recording with ${system}`);
  return () => rmSync(folder, { recursive: true, force: true });
}
