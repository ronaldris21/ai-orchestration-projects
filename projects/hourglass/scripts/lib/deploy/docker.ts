// Docker side of the deploy: idempotent image builds, swapping the app containers' tag, health waits, smoke tests.
import { randomBytes } from "node:crypto";
import { connect } from "node:net";
import { isAbsolute, join, relative } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { APP_URLS } from "../app-urls";
import { PROJECT_ROOT, maskSecrets } from "../env";
import { candidatePorts, claimPort } from "../ports";
import { CI_DB_NAME } from "../db-targets";
import { CI_E2E_SERVER, E2E_SERVER_SETTINGS } from "../e2e-server";
import { pidAlive } from "../proc";
import { inRecovery, must, run, type RunResult, throwIfStopped } from "./exec";
import { REHEARSAL_NAME, tagOf } from "./history";

export const IMAGE = "hourglass";
export const COMPOSE_FILE = join(PROJECT_ROOT, "infra", "docker-compose.yml");
export const NETWORK = "clockify_default";

export type AppService = "app-test" | "app-prod";

/** Which compose file (and, for a stand-in, which project) a compose target runs under. The real targets share REAL_COMPOSE. */
export type ComposeRef = { readonly file: string; readonly project?: string };
export const REAL_COMPOSE: ComposeRef = Object.freeze({ file: COMPOSE_FILE });

/**
 * An app container the deploy swaps. The real deploy only ever uses the compose services in APP. Two forms exist for
 * tests alone: a standalone throwaway `app-ci-*` container on its own 33xx port and throwaway database, and a compose
 * stand-in with its own file and an `hgci-<8 hex>` project (`assertComposeTarget`), so CI never swaps the shared
 * app-test (:3100) or app-prod (:3200).
 *
 * `url` is where Node dials the app (127.0.0.1: the macOS resolver can't resolve `*.localhost`). `publicUrl` is what a
 * browser opens (the smoke suite), and `probeUrls` is every loopback family the target publishes: each must serve health.
 */
export type AppTarget =
  | { kind: "compose"; name: string; tagVar: string; url: string; publicUrl: string; probeUrls: readonly string[]; env: string; compose: ComposeRef }
  | { kind: "standalone"; name: string; port: number; url: string; env: string; databaseUrlInNetwork: string; authSecret: string };

export const APP = {
  "app-test": { kind: "compose", name: "app-test", tagVar: "HOURGLASS_TEST_TAG", url: "http://127.0.0.1:3100", publicUrl: APP_URLS.testing, probeUrls: ["http://127.0.0.1:3100"], env: "testing", compose: REAL_COMPOSE },
  "app-prod": {
    kind: "compose", name: "app-prod", tagVar: "HOURGLASS_PROD_TAG", url: "http://127.0.0.1:3200", publicUrl: APP_URLS.production,
    probeUrls: ["http://127.0.0.1:3200", "http://[::1]:3200"], env: "production", compose: REAL_COMPOSE,
  },
} as const satisfies Record<AppService, AppTarget>;

export const STANDALONE_NAME = /^app-ci-[0-9a-z]+(-[0-9a-z]+)*$/;

/** Throws unless a standalone target is a throwaway `app-ci-*` container: it can never stand for app-test or app-prod. */
export function assertStandalone(t: AppTarget): void {
  if (t.kind !== "standalone") return;
  if (!STANDALONE_NAME.test(t.name) || t.name.includes("app-test") || t.name.includes("app-prod")) {
    throw new Error(`refusing standalone app target "${t.name}": only throwaway app-ci-* containers`);
  }
  if (t.port < 3300 || t.port > 3399) throw new Error(`refusing standalone app target on port ${t.port}: previews and CI use 3300–3399`);
}

/** What a browser opens for the target (the smoke suite). A standalone container is opened at its own URL. */
export const publicUrlOf = (t: AppTarget): string => (t.kind === "compose" ? t.publicUrl : t.url);

export type ComposeTarget = Extract<AppTarget, { kind: "compose" }>;

/** `-f <file>`, plus `-p <project>` for a stand-in (`-p` outranks COMPOSE_PROJECT_NAME and the file's `name:`). The real targets name only the file. */
export const composeArgs = (t: ComposeTarget): string[] => (t.compose.project === undefined ? ["-f", t.compose.file] : ["-f", t.compose.file, "-p", t.compose.project]);

/**
 * The one command that recreates a compose app: one service, never its dependencies (the databases). `--force-recreate`
 * makes `up` recreate the container even when only its env file changed, so a rotated secret takes effect on a redeploy
 * of the commit that already runs. Every swap changes the tag anyway.
 */
export const appUpArgv = (t: ComposeTarget): string[] => ["compose", ...composeArgs(t), "--profile", "app", "up", "--detach", "--no-deps", "--force-recreate", t.name];

const STANDIN_PROJECT = /^hgci-[0-9a-f]{8}$/;

function composeTargetProblem(t: ComposeTarget): string | null {
  if (t.compose === REAL_COMPOSE) {
    const real = Object.hasOwn(APP, t.name) ? APP[t.name as AppService] : undefined;
    if (!real) return "the shared compose file is only for app-test and app-prod";
    return t.tagVar === real.tagVar ? null : `tagVar must be ${real.tagVar}`;
  }
  const { file, project } = t.compose;
  if (!isAbsolute(file) || !relative(PROJECT_ROOT, file).startsWith("..")) return "a stand-in needs its own absolute compose file outside the project (COMPOSE_FILE is inside it)";
  if (project === undefined || !STANDIN_PROJECT.test(project)) return "a stand-in's project must match hgci-<8 hex>";
  if (!STANDALONE_NAME.test(t.name) || t.name.includes("app-test") || t.name.includes("app-prod")) return "a stand-in's name must be app-ci-*";
  return t.tagVar === "HGCI_TAG" ? null : "a stand-in's tagVar must be HGCI_TAG";
}

/** Throws unless a compose target is the real app-test or app-prod, or a throwaway stand-in that names its own file and project. */
export function assertComposeTarget(t: AppTarget): void {
  if (t.kind !== "compose") return;
  const problem = composeTargetProblem(t);
  if (problem) throw new Error(`refusing compose target "${t.name}": ${problem}`);
}

export const imageRef = (sha: string) => `${IMAGE}:${tagOf(sha)}`;

export async function imageExists(ref: string): Promise<boolean> {
  return (await run("docker", ["image", "inspect", "--format", "{{.Id}}", ref])).code === 0;
}

/**
 * Builds `hourglass:<sha12>` from an exported tree of exactly that commit. Idempotent: an existing image for the
 * commit is reused, so re-deploying or retrying a commit never rebuilds it. Returns whether it built.
 */
export async function buildImage(sha: string, contextDir: string, echo: string): Promise<boolean> {
  const ref = imageRef(sha);
  if (await imageExists(ref)) return false;
  await must(
    "docker",
    ["build", "--tag", ref, "--build-arg", `GIT_SHA=${tagOf(sha)}`, "--label", `org.opencontainers.image.revision=${sha}`, contextDir],
    { echo },
  );
  return true;
}

/** What an app target runs could not be established. Never the same as "no container". */
export class OldAppError extends Error {}

/** How long a docker read may take: a hung docker must not hold the deploy lock. */
const DOCKER_READ_MS = 60_000;

/** A docker command that only reads. Docker failing, hanging or missing is an OldAppError; a stopped run keeps its own reason. */
export async function dockerRead(args: readonly string[], timeoutMs = DOCKER_READ_MS, exec = run): Promise<string> {
  const r = await exec("docker", args, { timeoutMs }).catch((err: Error) => {
    throwIfStopped();
    throw new OldAppError(`docker ${args[0]}: ${err.name === "TimeoutError" ? `no answer in ${timeoutMs / 1000} s` : err.message}`);
  });
  if (r.code !== 0) throw new OldAppError(maskSecrets(`docker ${args[0]} exited with ${r.code}: ${r.err.trim().split("\n").at(-1)}`));
  return r.out.trim();
}

/** The image the target runs (e.g. `hourglass:0123456789ab`), or null only when docker says there is no container. */
export async function runningImage(target: AppTarget, timeoutMs?: number): Promise<string | null> {
  assertComposeTarget(target);
  const list =
    target.kind === "compose"
      ? ["compose", ...composeArgs(target), "--profile", "app", "ps", "--all", "--quiet", target.name]
      : ["ps", "--all", "--quiet", "--no-trunc", "--filter", `name=^/?${target.name}$`];
  const ids = (await dockerRead(list, timeoutMs)).split("\n").filter(Boolean);
  if (!ids.length) return null;
  const lines = (await dockerRead(["inspect", "--format", "{{.State.Running}} {{.Config.Image}}", ...ids], timeoutMs)).split("\n");
  const live = lines.length === 1 ? lines : lines.filter((l) => l.startsWith("true "));
  if (live.length !== 1) throw new OldAppError(`${lines.length} ${target.name} containers, ${live.length} of them running: ${ids.map(tagOf).join(", ")}`);
  return live[0]!.replace(/^\S+ ?/, "");
}

/** The commit (12 hex) a `hourglass:<sha12>` reference points at, or "" for no container. Throws on any other reference. */
export function shaOfImage(ref: string | null): string {
  if (ref === null) return "";
  const sha = /^hourglass:([0-9a-f]{12})$/.exec(ref)?.[1];
  if (!sha) throw new OldAppError(`it runs the image "${ref}", not hourglass:<sha12>`);
  return sha;
}

export type PortFacts = { bound: boolean; connect: "refused" | "accepted" | "error" };

/**
 * Who holds a loopback address the target publishes. Ownership comes from Docker, never from the health body: the
 * version is public, so a process squatting the address can echo it. `bound` means the target's running container
 * lists that binding in `docker inspect`; Docker started it with that binding, and a bind can't be shared. Otherwise
 * a refused connect means the address is free, and anything else is foreign (an unknown state never passes).
 */
export function classifyPortOwner(facts: PortFacts): "ours" | "free" | "foreign" {
  if (facts.bound) return "ours";
  return facts.connect === "refused" ? "free" : "foreign";
}

/** True when `docker inspect` output (`NetworkSettings.Ports` as JSON) of a running container lists `hostIp:port` for any container port. */
export function portBound(portsJson: string, running: boolean, hostIp: string, port: number): boolean {
  if (!running) return false;
  try {
    const ports = JSON.parse(portsJson) as Record<string, { HostIp?: string; HostPort?: string }[] | null> | null;
    return Object.values(ports ?? {}).some((list) => (list ?? []).some((b) => b.HostIp === hostIp && b.HostPort === String(port)));
  } catch {
    return false;
  }
}

function tcpConnect(host: string, port: number, timeoutMs = 2000): Promise<PortFacts["connect"]> {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => (socket.destroy(), resolve("accepted")));
    socket.once("timeout", () => (socket.destroy(), resolve("error")));
    socket.once("error", (err: NodeJS.ErrnoException) => resolve(err.code === "ECONNREFUSED" ? "refused" : "error"));
  });
}

type OwnerDeps = { run?: typeof run; connect?: typeof tcpConnect; timeoutMs?: number };

/** What `docker inspect` and a raw TCP connect say about one address (`probe`: `http://127.0.0.1:3200` or `http://[::1]:3200`). */
export async function portOwnerFacts(target: ComposeTarget, probe: string, deps: OwnerDeps = {}): Promise<PortFacts> {
  const { run: exec, connect: dial = tcpConnect, timeoutMs } = deps;
  const url = new URL(probe);
  const hostIp = url.hostname.replace(/^\[|\]$/g, "");
  const port = Number(url.port);
  const [id] = (await dockerRead(["compose", ...composeArgs(target), "--profile", "app", "ps", "--quiet", target.name], timeoutMs, exec)).split("\n");
  let bound = false;
  if (id) {
    const [running = "", ...rest] = (await dockerRead(["inspect", "--format", "{{.State.Running}} {{json .NetworkSettings.Ports}}", id], timeoutMs, exec)).split(" ");
    bound = portBound(rest.join(" "), running === "true", hostIp, port);
  }
  return { bound, connect: await dial(hostIp, port) };
}

/**
 * Throws when a non-IPv4 address the target publishes (app-prod: `[::1]:3200`) is held by something other than the
 * target's own Docker binding. `free` passes: that is the first deploy of CLK-181, while the old container publishes
 * IPv4 only. From then on Docker holds the address for as long as the container runs.
 */
export async function assertPortOwned(target: AppTarget, deps: OwnerDeps = {}): Promise<void> {
  assertComposeTarget(target);
  if (target.kind !== "compose") return;
  for (const probe of target.probeUrls) {
    const { hostname, port } = new URL(probe);
    if (hostname === "127.0.0.1") continue;
    const owner = classifyPortOwner(await portOwnerFacts(target, probe, deps));
    if (owner === "foreign") throw new OldAppError(`${hostname}:${port} is held by something other than ${target.name}: see docs/operations.md (CLK-181)`);
  }
}

/** Throws when anything answers on an address the target would publish. For a first deploy: no container means nobody may be there. */
export async function assertPortsFree(target: AppTarget): Promise<void> {
  for (const probe of target.kind === "compose" ? target.probeUrls : [target.url]) {
    const { hostname, port, host } = new URL(probe);
    if ((await tcpConnect(hostname.replace(/^\[|\]$/g, ""), Number(port))) !== "refused") throw new OldAppError(`something answers on ${host}, but ${target.name} has no container`);
  }
}

const BIND_ERROR = /ports are not available:.*?listen tcp[46] (\[::1\]|127\.0\.0\.1):\d+: bind: address already in use/s;

/** The line for a swap that failed because another process holds the address Docker was to bind, else null. */
export function swapFailureHint(err: unknown, port: number): string | null {
  const m = BIND_ERROR.exec(err instanceof Error ? err.message : String(err));
  return m ? `${m[1]}:${port} is held by another process (lsof -nP -iTCP:${port} -sTCP:LISTEN)` : null;
}

/** Recreates one app container on `hourglass:<sha12>`. The other app containers and the databases are not touched. */
export async function swapApp(target: AppTarget, sha: string, echo: string): Promise<void> {
  assertComposeTarget(target);
  if (target.kind === "compose") {
    await must("docker", appUpArgv(target), { env: { [target.tagVar]: tagOf(sha) }, echo });
    return;
  }
  assertStandalone(target);
  await run("docker", ["rm", "--force", target.name]);
  await must(
    "docker",
    [
      "run", "--detach", "--name", target.name, "--network", NETWORK, "--publish", `127.0.0.1:${target.port}:3000`,
      "--label", "hourglass.role=ci-standin", "--label", `hourglass.owner-pid=${process.pid}`,
      "-e", "DATABASE_URL", "-e", "BETTER_AUTH_SECRET",
      "-e", "NODE_ENV=production", "-e", "PORT=3000", "-e", "HOSTNAME=0.0.0.0", "-e", `APP_ENV=${target.env}`,
      "-e", `APP_URL=${target.url}`, "-e", `BETTER_AUTH_URL=${target.url}`,
      imageRef(sha),
    ],
    { env: { DATABASE_URL: target.databaseUrlInNetwork, BETTER_AUTH_SECRET: target.authSecret }, echo },
  );
}

export type Health = { status?: string; env?: string; version?: string; db?: string };

/** Polls `<url>/api/health` until it answers 200 with `version` = the commit, so the old container can't pass for the new. */
export async function waitHealthy(url: string, sha: string, timeoutMs = 90_000): Promise<Health> {
  const deadline = Date.now() + timeoutMs;
  let last = "no answer";
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(3000) });
      const body = (await res.json()) as Health;
      if (res.status === 200 && body.version === tagOf(sha)) return body;
      last = `${res.status} ${JSON.stringify(body)}`;
    } catch (err) {
      last = err instanceof Error ? err.message : String(err);
    }
    throwIfStopped();
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`${url}/api/health not healthy on ${tagOf(sha)} within ${timeoutMs / 1000}s (last: ${last}; if db-test is near max_connections, see docs/operations.md)`);
}

/** `waitHealthy` on every family the target publishes: each must report the new version, so one family can't pass for both. */
export async function waitHealthyAll(target: AppTarget, sha: string, timeoutMs = 90_000): Promise<void> {
  const urls = target.kind === "compose" ? target.probeUrls : [target.url];
  await Promise.all(urls.map((url) => waitHealthy(url, sha, timeoutMs)));
}

/**
 * The env the smoke suite runs with. `SMOKE_ALLOW_WRITES` is "1" only for the rehearsal on a throwaway copy, and "0"
 * otherwise, so a value exported in the deployer's shell can never turn on sign-ups against testing or production.
 */
export function smokeEnv(url: string, env: string, sha: string, allowWrites = false): Record<string, string> {
  return { SMOKE_BASE_URL: url, SMOKE_ENV: env, SMOKE_VERSION: tagOf(sha), SMOKE_ALLOW_WRITES: allowWrites ? "1" : "0" };
}

/**
 * The smoke suite (tests/smoke) against a running environment. Read-only unless `allowWrites`, which only the
 * rehearsal passes. `root` is where the suite comes from: a deploy passes the pinned commit's export (with
 * node_modules linked in), the old-app rehearsal the running commit's.
 * With `allowWrites` a spec that skips itself (Playwright still exits 0) fails the run.
 */
export async function smokeTest(url: string, env: string, sha: string, echo: string, root = PROJECT_ROOT, allowWrites = false): Promise<void> {
  const { out } = await must(join(PROJECT_ROOT, "node_modules", ".bin", "playwright"), ["test", "--config", join(root, "playwright.smoke.config.ts")], {
    cwd: root,
    env: smokeEnv(url, env, sha, allowWrites),
    echo,
  });
  if (allowWrites && /^\s*\d+ skipped\b/m.test(stripVTControlCharacters(out))) throw new Error("the smoke skipped a test, so it does not prove that the app can write");
}

export type ThrowawayKind = "rehearsal" | "regression";

const KINDS = {
  rehearsal: {
    dbName: REHEARSAL_NAME,
    settings: { NODE_ENV: "production", APP_ENV: "rehearsal" },
    prefix: "hourglass-rehearsal-old",
    labels: (dbName: string) => ["hourglass.role=rehearsal", `hourglass.rehearsal-db=${dbName}`],
    limits: [] as string[],
  },
  regression: {
    dbName: CI_DB_NAME,
    settings: { ...E2E_SERVER_SETTINGS, APP_ENV: CI_E2E_SERVER.appEnv },
    prefix: "hourglass-regression",
    labels: () => ["hourglass.role=regression", `hourglass.owner-pid=${process.pid}`],
    limits: ["--memory", "768m", "--memory-swap", "768m"],
  },
} as const;

/**
 * Starts image `sha` on a throwaway database over the compose network, on a claimed 33xx port. "rehearsal": the image
 * production runs now, on the migrated copy. "regression": the release image on a `ci_*` database, with the settings of
 * CI's e2e server (E2E_SERVER_SETTINGS), because it runs the same suite. A failed or stopped
 * `docker run` removes its own container inside inRecovery, because `run` refuses every command after a stop.
 */
export async function startThrowawayApp(
  sha: string,
  dbName: string,
  databaseUrlInNetwork: string,
  kind: ThrowawayKind,
  deps: { run?: typeof run; inRecovery?: typeof inRecovery; claim?: typeof claimPort } = {},
): Promise<{ url: string; name: string; stop: () => Promise<void> }> {
  const { run: exec = run, inRecovery: recover = inRecovery, claim: claimOne = claimPort } = deps;
  const k = KINDS[kind];
  const host = new URL(databaseUrlInNetwork);
  if (host.hostname !== "db-test" || host.pathname !== `/${dbName}` || host.search !== "" || host.hash !== "" || host.pathname.includes("%") || !k.dbName.test(dbName))
    throw new Error(`refusing to start the ${kind} app on ${host.hostname}${host.pathname}: only a ${kind === "rehearsal" ? "rehearsal copy" : "throwaway ci_* database"} on db-test`);
  const name = `${k.prefix}-${tagOf(sha)}-${randomBytes(3).toString("hex")}`;
  let last = "";
  const taken = new Set<number>();
  const candidates = candidatePorts();
  for (let attempt = 0; attempt < 20; attempt++) {
    const claim = await claimOne({ ports: candidates.filter((p) => !taken.has(p)) });
    const port = claim.port;
    const url = `http://127.0.0.1:${port}`;
    const abandon = () =>
      recover(async () => {
        await exec("docker", ["rm", "--force", name]);
        await claim.release();
      });
    let r: RunResult;
    try {
      r = await exec(
        "docker",
        [
          "run", "--detach", "--rm", "--name", name, "--network", NETWORK, "--publish", `127.0.0.1:${port}:3000`,
          ...k.limits,
          ...k.labels(dbName).flatMap((l) => ["--label", l]),
          "-e", "DATABASE_URL", "-e", "BETTER_AUTH_SECRET",
          "-e", "PORT=3000", "-e", "HOSTNAME=0.0.0.0",
          ...Object.entries(k.settings).flatMap(([name, value]) => ["-e", `${name}=${value}`]),
          "-e", `APP_URL=${url}`, "-e", `BETTER_AUTH_URL=${url}`,
          imageRef(sha),
        ],
        { env: { DATABASE_URL: databaseUrlInNetwork, BETTER_AUTH_SECRET: randomBytes(32).toString("hex") } },
      );
    } catch (err) {
      await abandon();
      throw err;
    }
    if (r.code === 0) {
      return {
        url,
        name,
        stop: async () => {
          await exec("docker", ["rm", "--force", name]);
          await claim.release();
        },
      };
    }
    await abandon();
    taken.add(port);
    last = (r.err || r.out).trim();
    if (!/port is already allocated|address already in use/i.test(last)) break;
  }
  throw new Error(`could not start ${imageRef(sha)} on the ${kind} database: ${last}`);
}

type Lister = { run?: typeof run };

async function listRegression(exec: typeof run, o: { pid?: number; owners?: boolean } = {}): Promise<{ id: string; pid: number }[]> {
  const filters = ["--filter", "label=hourglass.role=regression", ...(o.pid === undefined ? [] : ["--filter", `label=hourglass.owner-pid=${o.pid}`])];
  const ls = await exec("docker", o.owners ? ["ps", "-a", ...filters, "--format", '{{.ID}} {{.Label "hourglass.owner-pid"}}'] : ["ps", "-aq", ...filters]);
  return ls.out
    .split("\n")
    .map((l) => l.trim().split(" "))
    .filter(([id]) => id)
    .map(([id, pid]) => ({ id: id!, pid: Number(pid ?? 0) }));
}

async function removeIds(exec: typeof run, ids: readonly string[]): Promise<number> {
  if (ids.length) await exec("docker", ["rm", "--force", ...ids]);
  return ids.length;
}

export async function removeRegressionContainers(ownerPid: number, deps: Lister = {}): Promise<number> {
  const exec = deps.run ?? run;
  return removeIds(exec, (await listRegression(exec, { pid: ownerPid })).map((c) => c.id));
}

export async function sweepRegressionContainers(deps: Lister = {}): Promise<number> {
  const exec = deps.run ?? run;
  return removeIds(exec, (await listRegression(exec, { owners: true })).filter((c) => !pidAlive(c.pid)).map((c) => c.id));
}

/**
 * Boots the new image against a database on the compose network (the rehearsal copy) and returns its health body.
 * `whileUp` runs right after the healthy answer, before the container goes; if it throws, so does this.
 * The container is throwaway: unique name, labelled with its rehearsal database for sweeping, removed on exit.
 */
export async function bootCheck(sha: string, rehearsalDb: string, databaseUrlInNetwork: string, whileUp: () => Promise<void>, timeoutMs = 60_000): Promise<Health> {
  const name = `hourglass-rehearsal-${tagOf(sha)}-${randomBytes(3).toString("hex")}`;
  await must(
    "docker",
    [
      "run", "--detach", "--rm", "--name", name, "--network", NETWORK,
      "--label", "hourglass.role=rehearsal", "--label", `hourglass.rehearsal-db=${rehearsalDb}`,
      "-e", "DATABASE_URL", "-e", "BETTER_AUTH_SECRET",
      "-e", "NODE_ENV=production", "-e", "PORT=3000", "-e", "HOSTNAME=0.0.0.0", "-e", "APP_ENV=rehearsal",
      "-e", "APP_URL=http://127.0.0.1:3000", "-e", "BETTER_AUTH_URL=http://127.0.0.1:3000",
      imageRef(sha),
    ],
    { env: { DATABASE_URL: databaseUrlInNetwork, BETTER_AUTH_SECRET: randomBytes(32).toString("hex") } },
  );
  try {
    const probe = "fetch('http://127.0.0.1:3000/api/health').then(async r=>{console.log(r.status+' '+await r.text())},e=>{console.log('0 '+e.message)})";
    const deadline = Date.now() + timeoutMs;
    let last = "";
    while (Date.now() < deadline) {
      const r = await run("docker", ["exec", name, "node", "-e", probe]);
      last = r.out.trim() || r.err.trim();
      const m = /^(\d+) (.*)$/s.exec(last);
      if (m?.[1] === "200") {
        await whileUp();
        return JSON.parse(m[2]!) as Health;
      }
      throwIfStopped();
      await new Promise((res) => setTimeout(res, 1000));
    }
    throw new Error(`new image did not become healthy on the rehearsal database (last: ${last})`);
  } finally {
    await run("docker", ["rm", "--force", name]);
  }
}

/** Removes rehearsal containers left behind by crashed runs: every one whose rehearsal database no live run owns. */
export async function sweepRehearsalContainers(liveDbs: readonly string[]): Promise<number> {
  const ls = await run("docker", ["ps", "--all", "--filter", "label=hourglass.role=rehearsal", "--format", '{{.ID}} {{.Label "hourglass.rehearsal-db"}}']);
  const ids = ls.out
    .split("\n")
    .map((l) => l.trim().split(" "))
    .filter(([id, db]) => id && !liveDbs.includes(db ?? ""))
    .map(([id]) => id!);
  if (ids.length) await run("docker", ["rm", "--force", ...ids]);
  return ids.length;
}
