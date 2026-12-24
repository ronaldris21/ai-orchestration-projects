// CLK-246: a deploy to testing or production needs the deploy test chain to have passed on exactly that tree. A CI
// record of the same tree proves it; otherwise the chain runs here, on the checkout being deployed, before the deploy
// lock. Rollback is not gated: it only ships a commit that was already deployed.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { childEnv, git, runLogged, sharedProjectDir } from "./cd/exec";
import { type CiRecord, ciRecordDir } from "./ci-record";
import { withCiSlot } from "./ci-slots";
import { DEPLOY_STAGE } from "./deploy-test-paths";
import { PROJECT_ROOT } from "./env";

export type DeployTestsGateDeps = {
  records: () => CiRecord[];
  treeOf: (sha: string) => string;
  run: (logFile: string) => Promise<number>;
  log: (m: string) => void;
  logDir: string;
};

export class DeployTestsFailed extends Error {
  constructor(readonly logFile: string) {
    super(`deploy tests failed (log ${logFile})`);
  }
}

/**
 * A record proves the deploy when it agrees with its own commit and its tree is the deploy's. The commit IDs are never
 * compared: a release deploys the `--merge` commit of the head that CI tested.
 */
const proves = (rec: CiRecord, deployTree: string): boolean =>
  rec.ok === true &&
  rec.clean === true &&
  rec.endSha === rec.sha &&
  rec.tree === deployTree &&
  rec.deployTests === "ran" &&
  (rec.stages ?? []).some((s) => s.name === DEPLOY_STAGE && s.ok);

/** Resolves "record <sha12>" or "ran inline"; rejects with DeployTestsFailed on red. */
export async function ensureDeployTests(deploySha: string, deps: DeployTestsGateDeps): Promise<string> {
  const deployTree = deps.treeOf(deploySha);
  const rec = deps.records().find((r) => proves(r, deployTree));
  if (rec) {
    deps.log(`deploy tests: passed in CI record ${rec.sha.slice(0, 12)} (same tree)`);
    return `record ${rec.sha.slice(0, 12)}`;
  }
  const logFile = join(deps.logDir, `${new Date().toISOString().replace(/[:.]/g, "-")}-${deploySha.slice(0, 12)}.log`);
  deps.log(`deploy tests: no CI record has this tree; running ${DEPLOY_STAGE} now (log ${logFile})`);
  if ((await deps.run(logFile)) !== 0) throw new DeployTestsFailed(logFile);
  deps.log("deploy tests: passed");
  return "ran inline";
}

/** Every readable CI record in `dir`; a missing folder or a half-written or foreign file counts for nothing. */
export function readCiRecords(dir: string): CiRecord[] {
  let names: string[];
  try {
    names = readdirSync(dir).filter((n) => n.endsWith(".json"));
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    try {
      const parsed: unknown = JSON.parse(readFileSync(join(dir, name), "utf8"));
      return parsed && typeof parsed === "object" ? [parsed as CiRecord] : [];
    } catch {
      return [];
    }
  });
}

export function deployTestsDeps(log: (m: string) => void): DeployTestsGateDeps {
  const shared = sharedProjectDir();
  return {
    records: () => readCiRecords(ciRecordDir(shared)),
    treeOf: (sha) => git(["rev-parse", `${sha}^{tree}`]),
    run: (logFile) =>
      withCiSlot(async () => (await runLogged("pnpm", ["run", DEPLOY_STAGE], logFile, { cwd: PROJECT_ROOT, env: childEnv(), group: true })).code, { priority: "release" }),
    log,
    logDir: join(shared, ".ai-setup", "runs", "deploy-tests"),
  };
}
