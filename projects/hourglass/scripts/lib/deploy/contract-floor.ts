// CLK-361: which versions the database still supports. A version may run only if its journal holds the `expands-in`
// migration of every contract migration the database has (docs/operations.md, "Which versions the database
// supports"). Anything unreadable throws, and the callers refuse.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";
import { PROJECT_ROOT } from "../env";
import { parseHeader } from "../migration-sql";
import { JOURNAL_PATH, type Journal, git } from "../migrations";
import { databaseFacts } from "./database";
import { type DeployRecord, NAME_ONE, type RollbackChoice, rollbackChoice, rollbackCommand, sameCommit, tagOf, utcMinute } from "./history";
import { projectDirAt } from "./project-dir";

/** `assumed`: the database didn't answer, so this one is counted without knowing that it ran there. */
export type Contract = { tag: string; ticket: string; expandsIn: string; assumed?: boolean };

/** Reads the project's files as `ref` had them, wherever its folder was then. */
function projectAt(root: string, ref: string): (path: string) => string {
  const top = git(root, ["rev-parse", "--show-toplevel"]).trim();
  const current = git(root, ["rev-parse", "--show-prefix"]).trim().replace(/\/$/, "");
  const { name } = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { name: string };
  const dir = projectDirAt(top, ref, current, name);
  return (path) => git(top, ["show", `${ref}:${dir ? `${dir}/` : ""}${path}`]);
}

/** The migration tags of `ref`'s journal. A missing journal throws: it is never an empty one. */
function journalTags(show: (path: string) => string, ref: string): string[] {
  const { entries } = JSON.parse(show(JOURNAL_PATH)) as Partial<Journal>;
  if (!Array.isArray(entries) || entries.some((e) => typeof e?.tag !== "string")) throw new Error(`${ref}: ${JOURNAL_PATH} is not a drizzle journal`);
  return entries.map((e) => e.tag);
}

/** The contract migrations among the first `recorded` entries of the journal at `ref` (null: all of them). */
export function contractsAt(ref: string, recorded: number | null, root = PROJECT_ROOT): Contract[] {
  const show = projectAt(root, ref);
  const tags = journalTags(show, ref);
  if (recorded !== null && recorded > tags.length) throw new Error(`the database records ${recorded} migrations, ${ref} has ${tags.length}: git fetch origin`);
  return tags.slice(0, recorded ?? tags.length).flatMap((tag) => {
    const header = parseHeader(show(`drizzle/${tag}.sql`));
    if (header.kind === "malformed") throw new Error(`${ref}: ${tag} has a header nobody can read: ${header.line}`);
    return header.kind === "contract" ? [{ tag, ticket: header.ticket, expandsIn: header.expandsIn.replace(/\.sql$/, "") }] : [];
  });
}

/** The first contract the version `sha` doesn't fit, or null. */
export function unmetContract(sha: string, contracts: readonly Contract[], root = PROJECT_ROOT): Contract | null {
  if (contracts.length === 0) return null;
  const tags = new Set(journalTags(projectAt(root, sha), sha));
  return contracts.find((c) => !tags.has(c.expandsIn)) ?? null;
}

type Sources = { root?: string; facts?: typeof databaseFacts };

/**
 * The contracts the database at `url` has, read from `ref`'s journal. An answer with no readable count refuses. With no
 * answer at all, every contract of `ref` counts, so a rollback stays possible in an outage and can only refuse too much.
 */
export async function databaseContracts(url: string, ref: string, log: (m: string) => void, { root = PROJECT_ROOT, facts = databaseFacts }: Sources = {}): Promise<Contract[]> {
  const recorded = await facts(url).then(
    (f) => f.recorded,
    (err: unknown) => {
      // The server's own error is an answer: it is up, and the count can't be read.
      if (err instanceof postgres.PostgresError) throw new Error(`the database answers and its migrations can't be read: ${err.message}`);
      return null;
    },
  );
  if (recorded === 0) throw new Error("the database answers and records no migrations: the wrong database, or a role that can't see them");
  if (recorded !== null) return contractsAt(ref, recorded, root);
  log(`the database does not answer, so every migration on ${ref} is counted`);
  return contractsAt(ref, null, root).map((c) => ({ ...c, assumed: true }));
}

const goodDeploy = (r: DeployRecord) => r.action === "deploy" && r.result === "ok";

/**
 * `rollbackChoice`, kept to the versions the database supports: a target that doesn't fit is refused with the oldest
 * version that does, and no refusal offers one that doesn't. With no contract the answer is `rollbackChoice`'s own.
 */
export function choiceWithin(
  contracts: readonly Contract[],
  records: readonly DeployRecord[],
  running: { current: string; reason: string },
  to: string | undefined,
  eligible: (sha: string) => boolean,
  root = PROJECT_ROOT,
): RollbackChoice {
  const choice = rollbackChoice(records, running, to, eligible);
  if (contracts.length === 0) return choice;
  const unmet = (sha: string) => unmetContract(sha, contracts, root);
  const allowed = (sha: string) => eligible(sha) && !unmet(sha);
  const fitting = records.filter((r) => goodDeploy(r) && allowed(r.sha));
  const oldest = fitting.some((r) => !sameCommit(r.sha, running.current)) ? fitting[0] : undefined;
  const forward = "No earlier version works with this database: fix forward.";
  if ("target" in choice) {
    const missing = unmet(choice.target);
    if (!missing) return choice;
    const where = missing.assumed ? "may be" : "is";
    const floor = oldest ? `Oldest version allowed: ${tagOf(oldest.sha)}, deployed ${utcMinute(oldest.time)}.` : forward;
    return {
      refuse: `\`${missing.tag}\` (${missing.ticket}) ${where} in the production database and needs a version with \`${missing.expandsIn}\`; ${tagOf(choice.target)} doesn't have it. Nothing was changed. ${floor}`,
    };
  }
  const kept = rollbackChoice(records, running, to, allowed);
  if (oldest || "target" in kept) return kept;
  return { refuse: `${kept.refuse.replace(NAME_ONE, "")} ${forward}` };
}

type Release = { release: string; running: string; firstDeploy: boolean; records: readonly DeployRecord[]; eligible: (sha: string) => boolean; root?: string };

/**
 * Why a production deploy of `release` may not start, or null: the version production runs has to keep working once
 * every migration of the release has run. Only a declared first deploy, which has no running version, skips it.
 */
export function releaseRefusal({ release, running, firstDeploy, records, eligible, root = PROJECT_ROOT }: Release): string | null {
  if (!running) return firstDeploy ? null : "cannot tell what production runs, so the release can't be checked against it. Nothing was changed.";
  const contracts = contractsAt(release, null, root);
  const missing = unmetContract(running, contracts, root);
  if (!missing) return null;
  const back = records.findLast((r) => goodDeploy(r) && eligible(r.sha) && !unmetContract(r.sha, contracts, root));
  const next = back ? `First put back a version that fits it: ${rollbackCommand(back.sha)}` : "No deployed version fits this release: fix forward.";
  return `\`${missing.tag}\` (${missing.ticket}) is in this release and needs a running version with \`${missing.expandsIn}\`; ${tagOf(running)} doesn't have it. Nothing was changed. ${next}`;
}
