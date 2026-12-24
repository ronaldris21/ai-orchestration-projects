// What production runs, proven before a deploy changes anything (CLK-297). "Docker didn't say" is never read as "no old app".
import { maskSecrets } from "../env";
import { type DbTarget, databaseFacts } from "./database";
import { type AppTarget, OldAppError, assertPortOwned, assertPortsFree, dockerRead, imageRef, runningImage, shaOfImage } from "./docker";
import { rollbackCommand } from "./history";

/** `firstDeploy`: the operator declared it. `lastServed`: the commit the records say production last served, or "". */
export type OldAppTarget = { app: AppTarget; label: string; db: DbTarget; firstDeploy: boolean; lastServed: string };
export type OldAppDeps = {
  commitKnown: (sha: string) => boolean;
  facts?: typeof databaseFacts;
  timeoutMs?: number;
  /** Whether a rollback to `sha` would be accepted by a database with this many migrations (CLK-361). */
  fits?: (sha: string, recorded: number) => boolean;
};

/** The commit a target runs ("" when docker says there is no container), or why nobody can tell. */
export async function readOldApp(app: AppTarget, timeoutMs?: number): Promise<{ sha: string } | { reason: string }> {
  try {
    return { sha: shaOfImage(await runningImage(app, timeoutMs)) };
  } catch (err) {
    if (err instanceof OldAppError) return { reason: err.message };
    throw err;
  }
}

/** The commit production runs, its image and commit present and its database the right one. "" only for a proven first deploy. */
export async function proveOldApp(prod: OldAppTarget, { commitKnown, facts = databaseFacts, timeoutMs, fits }: OldAppDeps): Promise<{ sha: string; recorded: number }> {
  const { app, label, firstDeploy, lastServed } = prod;
  const sha = shaOfImage(await runningImage(app, timeoutMs));
  const { tables, recorded } = await facts(prod.db.url).catch((err) => {
    throw new OldAppError(maskSecrets(`cannot read ${label}'s database: ${err}`));
  });
  if (sha) {
    const runs = `${label} runs ${imageRef(sha)}`;
    if (firstDeploy) throw new OldAppError(`${runs}: drop --first-production-deploy`);
    await dockerRead(["image", "inspect", "--format", "{{.Id}}", imageRef(sha)], timeoutMs);
    if (!commitKnown(sha)) throw new OldAppError(`${runs}, but commit ${sha} is not in this clone: git fetch origin`);
    if (!recorded) throw new OldAppError(`${runs}, but its database records no migrations: is it the wrong database?`);
  } else {
    const evidence = [lastServed && `it last served ${imageRef(lastServed)}`, tables && `its database has ${tables} tables`].filter(Boolean).join(" and ");
    const next = lastServed && (fits?.(lastServed, recorded) ?? true) ? `. The owner runs, in a terminal: ${rollbackCommand(lastServed)}` : ": tell the owner, change nothing";
    if (evidence) throw new OldAppError(`${label} has no ${app.name} container, but ${evidence}${next}`);
    if (!firstDeploy) throw new OldAppError(`no ${app.name} container, no record and an empty database: if ${label} was never deployed, declare it with --first-production-deploy`);
    await assertPortsFree(app);
  }
  await assertPortOwned(app, { timeoutMs });
  return { sha, recorded };
}

/**
 * The checks of a deploy's first step and of `pipeline preflight`; they only read. An unreadable app-test only warns: nothing
 * is rehearsed against it, and it must not hold up a production fix.
 */
export async function preflightChecks(testingApp: AppTarget | null, prod: OldAppTarget | null, log: (m: string) => void, deps: OldAppDeps) {
  const test = testingApp ? await readOldApp(testingApp, deps.timeoutMs) : { sha: "" };
  if ("reason" in test) log(`!! ${testingApp?.name} unreadable: ${test.reason}; no swap-back for testing in this run`);
  const prevTest = "sha" in test ? test.sha : "";
  if (!prod) return { prevTest, prevProd: "", summary: "" };
  const { sha, recorded } = await proveOldApp(prod, deps);
  const old = `old app ${imageRef(sha)}: image and commit present, ${recorded} migrations recorded, addresses ours or free`;
  return { prevTest, prevProd: sha, summary: sha ? old : `first deploy of ${prod.label}, declared: no container, no record, an empty database` };
}
