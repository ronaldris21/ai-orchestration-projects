// `pnpm evidence <ID>`: scripts/e2e.ts with playwright.evidence.config.ts, which records into EVIDENCE_DIR. Nothing is
// downloaded: where the ffmpeg build Playwright records with is missing, a folder of links to the cached browsers lets
// the installed ffmpeg stand in for it.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const dir = process.env.EVIDENCE_DIR;
if (!dir) throw new Error("EVIDENCE_DIR is not set: run `ai-evidence-gif <ticket ID>`");
const env: NodeJS.ProcessEnv = { ...process.env, EVIDENCE_ID: process.argv[2] };

const from = (parent: string, name: string) => createRequire(parent).resolve(`${name}/package.json`);
const core = dirname(from(from(from(import.meta.url, "@playwright/test"), "playwright"), "playwright-core"));
const { browsers } = JSON.parse(readFileSync(join(core, "browsers.json"), "utf8")) as { browsers: { name: string; revision: string }[] };
const wanted = `ffmpeg-${browsers.find((b) => b.name === "ffmpeg")!.revision}`;
const binary = `ffmpeg-${process.platform === "darwin" ? "mac" : "linux"}`;
const cache = env.PLAYWRIGHT_BROWSERS_PATH ?? join(homedir(), "Library", "Caches", "ms-playwright");
if (existsSync(cache) && !existsSync(join(cache, wanted, binary))) {
  const folder = join(dir, "browsers");
  mkdirSync(join(folder, wanted), { recursive: true });
  for (const entry of readdirSync(cache)) if (entry !== wanted) symlinkSync(join(cache, entry), join(folder, entry));
  symlinkSync(spawnSync("which", ["ffmpeg"], { encoding: "utf8" }).stdout.trim(), join(folder, wanted, binary));
  env.PLAYWRIGHT_BROWSERS_PATH = folder;
  console.log(`evidence: ${wanted} is not installed; recording with the installed ffmpeg`);
}

process.exit(spawnSync("tsx", ["scripts/e2e.ts", "--config", "playwright.evidence.config.ts"], { stdio: "inherit", env }).status ?? 1);
