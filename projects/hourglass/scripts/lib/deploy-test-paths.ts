// CLK-246: which diffs need the deploy test chain. Pure and free of runtime imports, because vitest.config.ts loads it.

export const DEPLOY_STAGE = "test:integration:deploy";

/** The files of the `integration-deploy` vitest project: they build and run Docker images or stop whole processes. */
export const DEPLOY_TEST_FILES: readonly string[] = [
  "tests/integration/deploy-phases.test.ts",
  "tests/integration/deploy-old-app-rehearsal.test.ts",
  "tests/integration/deploy-port-squat.test.ts",
  "tests/integration/deploy-previous-image.test.ts",
  "tests/integration/preview-stop.test.ts",
];

/**
 * Project-relative prefixes, matched as `riskPaths` are. A change under any of them runs the chain. When
 * deploy-test-paths.test.ts names a new dependency, add it here; an entry never leaves to make that test pass.
 */
export const DEPLOY_PATHS: readonly string[] = [
  "scripts/", // the deploy, preview, lock and database machinery under test
  "infra/", // the containers the deploy swaps
  "drizzle/", // migrations the rehearsal runs
  "Dockerfile", // the image under test
  ".dockerignore", // what goes into the image
  "package.json", // the scripts and dependencies of the image and the runners
  "pnpm-lock.yaml", // the installed versions
  "pnpm-workspace.yaml", // the pipeline names and install settings
  ".nvmrc", // the Node version
  "next.config.", // the standalone build
  "tsconfig.json", // how every file under test compiles
  ".env.example", // the names of the settings the app needs
  "vitest.config.ts", // the project that runs the chain
  "playwright.config.ts", // the deploy's regression runner
  "playwright.smoke.config.ts", // the deploy's smoke runner
  "tests/smoke/", // the smoke suite every deploy step runs
  "tests/permissions-policy.ts", // imported by the smoke suite
  "tests/e2e/health.spec.ts", // a regression spec deploy-phases runs
  "tests/e2e/tracker-list.spec.ts", // a regression spec deploy-phases runs
  "tests/e2e/helpers.ts", // imported by their account fixture
  "tests/e2e/release-gate.ts", // what the regression leaves out
  "tests/e2e/fixtures/", // set-up and fixtures of the regression specs
  "tests/integration/deploy-", // the chain's own tests
  "tests/integration/preview-stop.test.ts",
  "tests/integration/helpers/",
  "tests/integration/fixtures/", // the stand-in deploy and preview processes
  "tests/integration/global-setup.ts", // the database the chain runs against
  "tests/unit/helpers/", // deploy-phases imports the Docker policy
  "src/db/", // target guard, schema and client
  "src/config/ports.ts", // the ports the target guard judges by
  "src/config/home.ts", // src/proxy.ts loads it, and a deploy test reaches the proxy
  "src/app/api/health/", // every deploy step waits on it
  "src/server/health.ts", // behind the health route
  "src/instrumentation", // runs at container start
  "src/proxy.ts", // health and smoke requests pass through it
  "src/lib/host-gate.ts", // the host gate those requests pass
  "src/lib/self-request.ts", // how that gate knows the server's own requests
  "src/server/auth", // the rehearsal's write smoke signs up and in
  "src/lib/sign-in.ts", // imported by `pipeline status`, which preview-stop spawns
  "src/lib/time/", // imported by the tracker-list regression spec
  "src/lib/dates/", // the zone maths src/lib/time re-exports
  "src/lib/billing/types.ts", // imported by the schema
  "src/lib/csp.ts", // imported by the CSP smoke spec
  "src/lib/app-origin.ts", // imported by the proxy
  "src/lib/tombstone-retention.ts", // imported by `pipeline status`, which preview-stop spawns
];

export const isDeployPath = (path: string): boolean => DEPLOY_PATHS.some((entry) => path === entry || path.startsWith(entry));

export type DeployTestsInput = {
  force: boolean;
  release: boolean;
  dirty: boolean;
  /** The merge base with origin/dev, or null when it can't be resolved. */
  base: string | null;
  changed: readonly string[] | null;
};

export type DeployTestsDecision = { run: boolean; reason: string; base: string | null; matched: string[] };

function reasonToRun(i: DeployTestsInput, matched: readonly string[]): string | null {
  if (i.force) return "forced (--deploy-tests always)";
  if (i.release) return "release run (CI_PRIORITY=release)";
  if (i.dirty) return "uncommitted changes";
  if (i.base === null || i.changed === null) return "base unresolved";
  if (i.changed.length === 0) return "no diff against origin/dev: a branch tip or release head runs everything";
  if (matched.length === 0) return null;
  const more = matched.length > 3 ? ` (+${matched.length - 3} more)` : "";
  return `deploy paths changed: ${matched.slice(0, 3).join(", ")}${more}`;
}

/** Skips only when a resolved, clean, non-empty diff touches no deploy path and nobody asked for a run. */
export function decideDeployTests(i: DeployTestsInput): DeployTestsDecision {
  const matched = (i.changed ?? []).filter(isDeployPath);
  const reason = reasonToRun(i, matched);
  return { run: reason !== null, reason: reason ?? "no deploy paths changed", base: i.base, matched };
}

/**
 * The files that differ between the merge base with origin/dev and HEAD, relative to the folder `git` runs in. A rename
 * lists both paths. It never fetches: a stale origin/dev only widens the diff.
 */
export function readDeployDiff(git: (args: string[]) => string): { base: string | null; changed: string[] | null } {
  try {
    const base = git(["merge-base", "origin/dev", "HEAD"]).trim();
    if (!base) return { base: null, changed: null };
    const changed = git(["diff", "--name-only", "--no-renames", "--relative", "-z", base, "HEAD"]).split("\0").filter(Boolean);
    return { base, changed };
  } catch {
    return { base: null, changed: null };
  }
}
