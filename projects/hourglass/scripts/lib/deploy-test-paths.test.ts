// CLK-246. The list in deploy-test-paths.ts is only safe while it covers everything the deploy tests depend on, so the
// dependency closure is computed here from the real files: a new import or spawned file outside the list fails.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import ts from "typescript";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEPLOY_PATHS, DEPLOY_TEST_FILES, type DeployTestsInput, decideDeployTests, isDeployPath, readDeployDiff } from "./deploy-test-paths";
import { PROJECT_ROOT } from "./env";

const CODE = /\.(ts|tsx|mts|js|mjs)$/;
const posix = (p: string) => p.split("\\").join("/");
const inProject = (abs: string) => posix(relative(PROJECT_ROOT, abs));
const isFile = (abs: string) => existsSync(abs) && statSync(abs).isFile();
const read = (rel: string) => readFileSync(join(PROJECT_ROOT, rel), "utf8");

const NOT_IN_GATE = "release-gate.ts names it to leave it out of the deploy's regression, so no deploy step runs it";

/** Files the closure names whose content cannot change what the deploy tests prove. Each needs its reason; none is followed. */
const EXEMPT: Record<string, string> = {
  "tests/e2e/error-logging.spec.ts": NOT_IN_GATE,
  "tests/e2e/csp-report.spec.ts": NOT_IN_GATE,
  "tests/e2e/hg.spec.ts": NOT_IN_GATE,
  "tests/e2e/system-pages-errors.spec.ts": NOT_IN_GATE,
  "tests/e2e/session-isolation.spec.ts": NOT_IN_GATE,
  "tests/e2e/hg-network.spec.ts": NOT_IN_GATE,
  "tests/e2e/self-request.spec.ts": NOT_IN_GATE,
  ".ai-setup/config.json": "the chain reads only ciSlots from it, which sets the worker count",
};

/** What git would commit. A literal naming build output or a test's own log is not a dependency a diff can change. */
const SOURCE_FILES = new Set(
  execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: PROJECT_ROOT, encoding: "utf8", maxBuffer: 1 << 26 }).split("\n"),
);

/** The file an import specifier names, project-relative; null for a package. */
function resolveImport(spec: string, importer: string): string | null {
  if (!spec.startsWith(".") && !spec.startsWith("@/")) return null;
  const base = spec.startsWith("@/") ? join(PROJECT_ROOT, "src", spec.slice(2)) : resolve(PROJECT_ROOT, dirname(importer), spec);
  const bare = base.replace(/\.js$/, "");
  const found = [base, `${bare}.ts`, `${bare}.tsx`, `${bare}.mts`, `${bare}.mjs`, join(bare, "index.ts")].find(isFile);
  if (!found) throw new Error(`${importer}: cannot resolve ${spec}`);
  return inProject(found);
}

const imports = (rel: string, source: string): string[] =>
  ts.preProcessFile(source, true, true).importedFiles.flatMap((i) => resolveImport(i.fileName, rel) ?? []);

/** Every string literal, and the trailing literal run of every `join(…)`: the ways a file is named without an import. */
function literals(rel: string, source: string): string[] {
  const out: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteralLike(node)) out.push(node.text);
    if (ts.isCallExpression(node) && /(^|\.)(join|resolve)$/.test(node.expression.getText(file))) {
      const tail: string[] = [];
      for (const arg of [...node.arguments].reverse()) {
        if (!ts.isStringLiteralLike(arg)) break;
        tail.unshift(arg.text);
      }
      if (tail.length > 1) out.push(tail.join("/"));
    }
    ts.forEachChild(node, visit);
  };
  const file = ts.createSourceFile(rel, source, ts.ScriptTarget.Latest, true);
  visit(file);
  return out;
}

/** Project files a literal points at, from the project root or the file's own folder. `.env*` is only ever `.env.example`. */
function namedFiles(rel: string, source: string): string[] {
  return literals(rel, source)
    .filter((l) => (l.includes("/") || extname(l) !== "" || l === "Dockerfile") && !l.startsWith("/") && l.length < 200)
    .flatMap((l) => [resolve(PROJECT_ROOT, l), resolve(PROJECT_ROOT, dirname(rel), l)])
    .filter(isFile)
    .map(inProject)
    .filter((f) => SOURCE_FILES.has(f))
    .filter((f) => !basename(f).startsWith(".env") || basename(f) === ".env.example");
}

/** Everything reachable from `seeds`, each with the file that first led to it. */
function closure(seeds: readonly string[]): Map<string, string> {
  const found = new Map(seeds.map((s) => [s, "(seed)"]));
  const queue = [...seeds];
  for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
    if (!CODE.test(file) || file in EXEMPT) continue;
    const source = read(file);
    for (const next of [...imports(file, source), ...namedFiles(file, source)]) {
      if (found.has(next)) continue;
      found.set(next, file);
      queue.push(next);
    }
  }
  return found;
}

const uncovered = (deps: Map<string, string>, covered: (p: string) => boolean): string[] =>
  [...deps].filter(([f]) => !covered(f) && !(f in EXEMPT)).map(([f, from]) => `${f} (from ${from})`);

const listed = (dir: string, pattern: RegExp) =>
  readdirSync(join(PROJECT_ROOT, dir), { recursive: true, encoding: "utf8" })
    .map((f) => posix(join(dir, f)))
    .filter((f) => pattern.test(f));

const SEEDS = [
  ...DEPLOY_TEST_FILES,
  "playwright.config.ts",
  "playwright.smoke.config.ts",
  "tests/e2e/health.spec.ts",
  "tests/e2e/tracker-list.spec.ts",
  ...listed("tests/smoke", /\.spec\.ts$/),
];

/** Why a tests/integration file belongs in the deploy project, or null. It and the tests/** modules it uses are read. */
function deployReason(test: string, source: (rel: string) => string): string | null {
  if (basename(test).startsWith("deploy-")) return "its name starts with deploy-";
  const seen = new Set([test]);
  const queue = [test];
  for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
    const text = source(file);
    if (literals(file, text).includes("docker")) return `${file} runs docker`;
    const uses = [...imports(file, text), ...namedFiles(file, text)];
    const heavy = uses.find((u) => /^scripts\/lib\/deploy\/(docker|pipeline)\.ts$/.test(u));
    if (heavy) return `${file} uses ${heavy}`;
    for (const next of uses.filter((u) => u.startsWith("tests/") && CODE.test(u) && !seen.has(u))) {
      seen.add(next);
      queue.push(next);
    }
  }
  return null;
}

describe("the deploy project holds every Docker-spawning integration test", () => {
  it("lists files that exist, each once", () => {
    for (const f of DEPLOY_TEST_FILES) expect(isFile(join(PROJECT_ROOT, f)), f).toBe(true);
    expect(new Set(DEPLOY_TEST_FILES).size).toBe(DEPLOY_TEST_FILES.length);
  });

  it("has every tests/integration file that is a deploy test or reaches Docker", () => {
    const missing = listed("tests/integration", /\.test\.ts$/)
      .filter((f) => !DEPLOY_TEST_FILES.includes(f))
      .flatMap((f) => {
        const reason = deployReason(f, read);
        return reason ? [`${f}: ${reason}`] : [];
      });
    expect(missing, "add it to DEPLOY_TEST_FILES").toEqual([]);
  });

  it("flags a planted file by name, by a docker literal and by a deploy import", () => {
    const planted = (source: string) => (rel: string) => (rel.startsWith("tests/integration/zz-") || rel.startsWith("tests/integration/deploy-x") ? source : read(rel));
    expect(deployReason("tests/integration/deploy-x.test.ts", planted(""))).toMatch(/starts with deploy-/);
    expect(deployReason("tests/integration/zz-a.test.ts", planted('spawnSync("docker", ["info"]);'))).toMatch(/runs docker/);
    expect(deployReason("tests/integration/zz-b.test.ts", planted('import { swapApp } from "../../scripts/lib/deploy/docker";'))).toMatch(/uses scripts\/lib\/deploy\/docker\.ts/);
    expect(deployReason("tests/integration/zz-c.test.ts", planted('import { localPreviousImage } from "./helpers/previous-image";'))).toMatch(/previous-image\.ts runs docker/);
    expect(deployReason("tests/integration/zz-d.test.ts", planted('import { testingDbUrl } from "../../scripts/lib/deploy/database";'))).toBeNull();
  });
});

describe("DEPLOY_PATHS covers what the deploy tests depend on", () => {
  const deps = closure(SEEDS);

  it("has every imported or spawned file", () => {
    expect(deps.size).toBeGreaterThan(SEEDS.length + 20);
    expect(uncovered(deps, isDeployPath), "add the prefix to DEPLOY_PATHS; never drop an entry to pass").toEqual([]);
  });

  it("names the importer when an entry is dropped", () => {
    const without = (p: string) => isDeployPath(p) && !p.startsWith("src/db/");
    expect(uncovered(deps, without).join("\n")).toMatch(/src\/db\/target-guard\.ts \(from /);
  });

  it("gives every exemption a reason and keeps none that is unused", () => {
    for (const [file, reason] of Object.entries(EXEMPT)) {
      expect(reason.length, file).toBeGreaterThan(10);
      expect(deps.has(file), `${file} is no longer reached`).toBe(true);
    }
  });

  it("holds the entries the ticket names", () => {
    for (const p of ["scripts/", "infra/", "drizzle/", "Dockerfile", "package.json", "pnpm-lock.yaml", "next.config.", "src/app/api/health/", "src/db/", ".env.example"])
      expect(DEPLOY_PATHS).toContain(p);
    for (const p of ["next.config.ts", "src/app/api/health/route.ts"]) expect(isDeployPath(p), p).toBe(true);
    for (const p of ["src/app/(app)/reports/page.tsx", "src/server/reports.ts", "docs/operations.md", "tests/integration/reports-weekly.test.ts"])
      expect(isDeployPath(p), p).toBe(false);
  });
});

// `/_next/…` literals are framework assets (headers.spec.ts asks for a missing one), not pages an e2e spec could visit.
describe("smoke-routes-covered", () => {
  it("every route the smoke specs open also appears in an e2e file, so a PR's own e2e stage visits it", () => {
    const routes = listed("tests/smoke", /\.spec\.ts$/).flatMap((f) => literals(f, read(f)).filter((l) => /^\/[\w./-]*$/.test(l) && !l.startsWith("/_next/")));
    const e2e = new Set(listed("tests/e2e", /\.ts$/).flatMap((f) => literals(f, read(f))));
    expect(routes).toEqual(expect.arrayContaining(["/", "/login", "/signup", "/reports", "/tags", "/api/health"]));
    expect(routes.filter((r) => !e2e.has(r))).toEqual([]);
  });
});

describe("decideDeployTests", () => {
  const skip: DeployTestsInput = { force: false, release: false, dirty: false, base: "a".repeat(40), changed: ["src/app/(app)/reports/page.tsx"] };
  const reason = (over: Partial<DeployTestsInput>) => decideDeployTests({ ...skip, ...over });

  it("skips a clean diff that touches no deploy path", () => {
    expect(reason({})).toEqual({ run: false, reason: "no deploy paths changed", base: skip.base, matched: [] });
  });

  it.each([
    ["forced", { force: true }, "forced (--deploy-tests always)"],
    ["a release run", { release: true }, "release run (CI_PRIORITY=release)"],
    ["a dirty tree", { dirty: true }, "uncommitted changes"],
    ["an unresolved base", { base: null }, "base unresolved"],
    ["an unreadable diff", { changed: null }, "base unresolved"],
    ["an empty diff", { changed: [] }, "no diff against origin/dev: a branch tip or release head runs everything"],
    ["a deploy path", { changed: ["docs/a.md", "scripts/lib/deploy/docker.ts"] }, "deploy paths changed: scripts/lib/deploy/docker.ts"],
  ])("runs on %s", (_what, over, why) => {
    expect(reason(over)).toMatchObject({ run: true, reason: why });
  });

  it("names three matched paths and counts the rest", () => {
    const changed = ["infra/a", "infra/b", "infra/c", "infra/d", "infra/e"];
    expect(reason({ changed }).reason).toBe("deploy paths changed: infra/a, infra/b, infra/c (+2 more)");
  });
});

describe("readDeployDiff on a real repository", () => {
  let root: string;
  let project: string;
  const git = (args: string[]) => execFileSync("git", args, { cwd: project, stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  const commit = (message: string) => {
    git(["add", "-A"]);
    git(["-c", "user.name=f", "-c", "user.email=f@example.invalid", "commit", "-q", "--no-verify", "-m", message]);
  };
  const write = (rel: string, text: string) => {
    mkdirSync(dirname(join(project, rel)), { recursive: true });
    writeFileSync(join(project, rel), text);
  };
  /** A branch off origin/dev with one commit made by `change`; returns the decision for it. */
  const after = (name: string, change: () => void) => {
    git(["checkout", "-q", "-b", name, "origin/dev"]);
    change();
    commit(name);
    const diff = readDeployDiff(git);
    return { diff, ...decideDeployTests({ force: false, release: false, dirty: false, ...diff }) };
  };

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "clk246-"));
    project = join(root, "projects", "p");
    mkdirSync(project, { recursive: true });
    execFileSync("git", ["init", "-q", "-b", "dev", root]);
    write("scripts/a.ts", "export const a = 1;\n");
    write("src/app/(app)/reports/page.tsx", "page\n");
    commit("base");
    git(["update-ref", "refs/remotes/origin/dev", "HEAD"]);
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("runs for an infra change, with paths relative to the project folder", () => {
    const d = after("infra", () => write("infra/x.yml", "x\n"));
    expect(d.diff.changed).toEqual(["infra/x.yml"]);
    expect(d.run).toBe(true);
  });

  it("skips an app-only change", () => {
    expect(after("app", () => write("src/app/(app)/reports/page.tsx", "changed\n")).run).toBe(false);
  });

  it("lists both sides of a rename out of a deploy path", () => {
    const d = after("rename", () => {
      mkdirSync(join(project, "src"), { recursive: true });
      git(["mv", "scripts/a.ts", "src/a.ts"]);
    });
    expect(d.diff.changed).toEqual(["scripts/a.ts", "src/a.ts"]);
    expect(d.run).toBe(true);
  });

  it("runs on origin/dev's own tip (empty diff)", () => {
    git(["checkout", "-q", "dev"]);
    expect(readDeployDiff(git).changed).toEqual([]);
  });

  it("has no base without origin/dev", () => {
    git(["checkout", "-q", "dev"]);
    git(["update-ref", "-d", "refs/remotes/origin/dev"]);
    expect(readDeployDiff(git)).toEqual({ base: null, changed: null });
  });
});
