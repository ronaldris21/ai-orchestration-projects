// pnpm migrations — first `pnpm pipeline ci` stage. Compares drizzle/ with the PR's target branch (origin/dev, or
// BASE_REF / --base <ref>) and with what production runs (origin/main, or DEPLOYED_REF). See scripts/lib/migrations.ts.
import { spawnSync } from "node:child_process";
import { checkMigrations, destructiveProblems, git } from "./lib/migrations";
import { PROJECT_ROOT } from "./lib/env";

const flag = process.argv.indexOf("--base");
const base = (flag >= 0 ? process.argv[flag + 1] : undefined) ?? process.env.BASE_REF ?? "origin/dev";
const deployed = process.env.DEPLOYED_REF ?? "origin/main";

// Refresh the refs we compare against, so a stale origin/dev can't pass a clash. Offline, use what we have.
const remoteBranches = [base, deployed].filter((r) => r.startsWith("origin/")).map((r) => r.slice("origin/".length));
const fetched = remoteBranches.length
  ? spawnSync("git", ["fetch", "-q", "origin", ...remoteBranches], { cwd: PROJECT_ROOT, timeout: 15_000 }).status === 0
  : true;

for (const ref of [base, deployed]) {
  if (spawnSync("git", ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { cwd: PROJECT_ROOT }).status !== 0) {
    console.error(`migrations: ref ${ref} not found. Run \`git fetch origin\`, or set BASE_REF / DEPLOYED_REF.`);
    process.exit(1);
  }
}
const short = (ref: string) => git(PROJECT_ROOT, ["rev-parse", "--short", ref]).trim();
const where = `${base} (${short(base)}), deployed ${deployed} (${short(deployed)})${fetched ? "" : ", not fetched: offline"}`;
const checked = checkMigrations(PROJECT_ROOT, { base, deployed });
const { added } = checked;
const problems = [...checked.problems, ...(await destructiveProblems(PROJECT_ROOT, deployed))];

if (problems.length) {
  console.error(`migrations: drizzle/ fails the migration rules against ${where}:`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`migrations ok: ${added.length} new on top of ${where}${added.length ? `: ${added.map((e) => e.tag).join(", ")}` : ""}`);
