// pnpm db:rebase-migration [--base <ref>] [tag...] — puts this branch's own migrations back on top of the PR target
// (default origin/dev, or BASE_REF): deletes them, restores drizzle/ from the target, and regenerates with db:generate.
import { spawnSync } from "node:child_process";
import { applyRebase, planRebase } from "./lib/migrations";
import { PROJECT_ROOT } from "./lib/env";

const args = process.argv.slice(2);
const flag = args.indexOf("--base");
const base = (flag >= 0 ? args[flag + 1] : undefined) ?? process.env.BASE_REF ?? "origin/dev";
const tags = args.filter((a, i) => a !== "--base" && i !== flag + 1);

const result = planRebase(PROJECT_ROOT, base, tags);
if (result.kind === "noop") {
  console.log(`db:rebase-migration: the journal already extends ${base}; nothing to do.`);
  process.exit(0);
}
if (result.kind === "refuse") {
  console.error(`db:rebase-migration: refusing, nothing changed. ${result.reason}`);
  process.exit(1);
}
const { plan } = result;
console.log(`db:rebase-migration: regenerating ${plan.own.map((e) => e.tag).join(", ")} on top of ${base}`);
for (const f of plan.deletes) console.log(`  delete  ${f}`);
console.log(`  restore drizzle/ from ${base} (${plan.restores.length} files)`);
applyRebase(PROJECT_ROOT, base, plan, (name) => {
  const r = spawnSync("pnpm", ["db:generate", "--name", name], { cwd: PROJECT_ROOT, stdio: "inherit" });
  if (r.status !== 0) {
    console.error("db:rebase-migration: db:generate failed; drizzle/ now matches the base, so rerun `pnpm db:generate` by hand.");
    process.exit(r.status ?? 1);
  }
});
console.log("db:rebase-migration: done. Review the new migration, then `git add drizzle && git commit`.");
