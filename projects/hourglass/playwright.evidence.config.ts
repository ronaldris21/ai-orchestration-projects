import { join } from "node:path";
import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

// `pnpm evidence <ID>` (scripts/evidence.ts, run by ai-evidence-gif) records the one e2e test tagged @evidence:<ID>.
// It starts from playwright.config.ts, so the global setup that refuses any other app or database stays.
const { EVIDENCE_DIR: dir, EVIDENCE_ID: id = "" } = process.env;
if (!dir || !/^[A-Za-z][A-Za-z0-9]*-\d+[a-z]?$/.test(id)) throw new Error("run `pnpm evidence <ticket ID>` with EVIDENCE_DIR set, as ai-evidence-gif does");
const desktop = base.projects![0]!;
const proxy = ["--proxy-server=http://127.0.0.1:9", `--proxy-bypass-list=<-loopback>;${new URL(base.use!.baseURL!).host}`];

export default defineConfig({
  ...base,
  grep: new RegExp(`@evidence:${id}(?![\\w-])`),
  workers: 1,
  outputDir: join(dir, "results"),
  use: {
    ...base.use,
    trace: "off",
    video: { mode: "on", size: { width: 1280, height: 720 } },
  },
  // Nothing listens on port 9, so only the app answers; `<-loopback>` stops Chromium skipping the proxy for other local
  // ports. Browser flags, so page.request and the request fixture, which are Node code, still reach the app.
  projects: [{ ...desktop, use: { ...desktop.use, launchOptions: { ...desktop.use?.launchOptions, slowMo: 300, args: proxy } } }],
});
