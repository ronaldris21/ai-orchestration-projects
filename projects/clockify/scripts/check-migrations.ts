// pnpm migrations — first `pnpm pipeline ci` stage. Fails when drizzle/meta/_journal.json is not an append-only
// extension of the base branch's journal (default origin/main; override with --base <ref> or MIGRATIONS_BASE).
import { compareJournals, describeProblem, git, readJournal, readJournalAt } from "./lib/migrations";
import { PROJECT_ROOT } from "./lib/env";

const flag = process.argv.indexOf("--base");
const base = (flag >= 0 ? process.argv[flag + 1] : undefined) ?? process.env.MIGRATIONS_BASE ?? "origin/main";

let baseJournal;
try {
  baseJournal = readJournalAt(PROJECT_ROOT, base);
} catch {
  console.error(`migrations: base ref ${base} not found. Run \`git fetch origin\`, or pass --base <ref>.`);
  process.exit(1);
}
const sha = git(PROJECT_ROOT, ["rev-parse", "--short", base]).trim();
const { added, problems } = compareJournals(baseJournal, readJournal(PROJECT_ROOT));

if (problems.length) {
  console.error(`migrations: drizzle/meta/_journal.json is not an append-only extension of ${base} (${sha}):`);
  for (const p of problems) console.error(`  - ${describeProblem(p, base)}`);
  console.error(`Fix: run \`pnpm db:rebase-migration\` (add \`--base <ref>\` if this branch is stacked on another), review the regenerated migration, and commit drizzle/.`);
  process.exit(1);
}
console.log(`migrations ok: ${added.length} new on top of ${base} (${sha})${added.length ? `: ${added.map((e) => e.tag).join(", ")}` : ""}`);
