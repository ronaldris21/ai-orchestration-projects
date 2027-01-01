// pnpm prove:error-log (CLK-71): the proof that a forced server error is exactly one JSON line in `docker logs`, with
// no customer data in it, and that the boundary shows the same digest. Runs the image of HEAD on a rehearsal copy
// (empty, migrated, named like the deploy rehearsal's so its sweeps reap a crashed run), never on a shared database. The app
// logs in as the copy's restricted role; this script breaks the copy as its owner.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { createRunRole, serverRoleProblem } from "./lib/app-role";
import { browserLaunch } from "./lib/browser";
import { runMigrations } from "./lib/db";
import { createRehearsalDb, inNetworkUrl } from "./lib/deploy/database";
import { buildImage, imageExists, imageRef, startThrowawayApp, waitHealthy } from "./lib/deploy/docker";
import { must, run } from "./lib/deploy/exec";
import { rehearsalDbName } from "./lib/deploy/history";
import { PROJECT_ROOT } from "./lib/env";
import { forceServerErrors, logProblems, logStats, makeCanaries } from "./lib/force-error";

function git(...args: string[]): string {
  const r = spawnSync("git", args, { cwd: PROJECT_ROOT, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
  return r.stdout.trim();
}

async function ensureImage(sha: string) {
  if (await imageExists(imageRef(sha))) return;
  const dir = mkdtempSync(join(tmpdir(), "prove-error-log-"));
  try {
    const prefix = git("rev-parse", "--show-prefix").replace(/\/$/, "");
    const tree = prefix ? `${sha}:${prefix}` : sha;
    await must("git", ["archive", "--format=tar", `--output=${join(dir, "src.tar")}`, tree], { cwd: git("rev-parse", "--show-toplevel") });
    await must("mkdir", [join(dir, "src")]);
    await must("tar", ["-xf", join(dir, "src.tar"), "-C", join(dir, "src")]);
    await buildImage(sha, join(dir, "src"), "prove");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const sha = git("rev-parse", "HEAD");
await ensureImage(sha);
const db = await createRehearsalDb(rehearsalDbName(sha));
let app: Awaited<ReturnType<typeof startThrowawayApp>> | undefined;
let code = 1;
try {
  await runMigrations(db.url);
  const login = await createRunRole(db.url, db.name);
  app = await startThrowawayApp(sha, db.name, inNetworkUrl(login.url), "rehearsal");
  await waitHealthy(app.url, sha);
  const wrongLogin = await serverRoleProblem(db.url, app.url, login.role);
  if (wrongLogin) throw new Error(wrongLogin);

  const canaries = makeCanaries();
  const since = new Date().toISOString();
  const browser = await chromium.launch({ channel: browserLaunch().channel, ...browserLaunch().launchOptions });
  let forced: Awaited<ReturnType<typeof forceServerErrors>>;
  try {
    forced = await forceServerErrors(await browser.newPage(), app.url, db.url, canaries);
  } finally {
    await browser.close();
  }
  const logs = await run("docker", ["logs", "--since", since, app.name]);
  const output = `${logs.out}\n${logs.err}`;
  const o = { renderDigest: forced.renderDigest, canaries: [canaries.email, canaries.name, canaries.password, canaries.text, ...forced.cookieValues] };
  const problems = logProblems(output, o);
  const s = logStats(output, o);
  console.log(`container ${app.name}, database ${db.name} as ${login.role}, image ${imageRef(sha)}`);
  for (const l of output.split("\n").filter((l) => l.includes('"evt":"request_error"'))) console.log(l);
  console.log(`render digest ${forced.renderDigest}: ${s.digestLines} line; action lines ${s.actionLines}; canaries ${s.canaries}; raw lines ${s.rawLines}`);
  for (const p of problems) console.log(`PROBLEM ${p}`);
  code = problems.length === 0 ? 0 : 1;
} finally {
  await app?.stop();
  await db.drop();
}
process.exit(code);
