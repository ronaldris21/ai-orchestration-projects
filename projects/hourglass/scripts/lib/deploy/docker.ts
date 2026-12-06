// Docker side of the deploy: idempotent image builds, swapping the app containers' tag, health waits, smoke tests.
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { PROJECT_ROOT } from "../env";
import { candidatePorts, claimPort } from "../ports";
import { must, run, throwIfStopped } from "./exec";
import { REHEARSAL_NAME, tagOf } from "./history";

export const IMAGE = "hourglass";
export const COMPOSE_FILE = join(PROJECT_ROOT, "infra", "docker-compose.yml");
export const NETWORK = "clockify_default";

export type AppService = "app-test" | "app-prod";

/**
 * An app container the deploy swaps. The real deploy only ever uses the compose services in APP. A standalone target
 * exists for tests alone: a throwaway `app-ci-*` container on its own 33xx port and throwaway database, so CI never
 * swaps the shared app-test (:3100) or app-prod (:3200).
 */
export type AppTarget =
  | { kind: "compose"; name: AppService; tagVar: string; url: string; env: string }
  | { kind: "standalone"; name: string; port: number; url: string; env: string; databaseUrlInNetwork: string; authSecret: string };

export const APP = {
  "app-test": { kind: "compose", name: "app-test", tagVar: "HOURGLASS_TEST_TAG", url: "http://127.0.0.1:3100", env: "testing" },
  "app-prod": { kind: "compose", name: "app-prod", tagVar: "HOURGLASS_PROD_TAG", url: "http://127.0.0.1:3200", env: "production" },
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

/** The image the target currently runs (e.g. `hourglass:0123456789ab`), or null when there is no container. */
export async function runningImage(target: AppTarget): Promise<string | null> {
  let id: string | undefined = target.name;
  if (target.kind === "compose") {
    const ps = await run("docker", ["compose", "-f", COMPOSE_FILE, "--profile", "app", "ps", "--all", "--quiet", target.name]);
    id = ps.code === 0 ? ps.out.trim().split("\n")[0] : undefined;
  }
  if (!id) return null;
  const r = await run("docker", ["inspect", "--format", "{{.Config.Image}}", id]);
  return r.code === 0 ? r.out.trim() || null : null;
}

/** The commit (12 hex) a `hourglass:<sha12>` reference points at, or "" for anything else. */
export function shaOfImage(ref: string | null): string {
  const m = ref ? /^hourglass:([0-9a-f]{12})$/.exec(ref) : null;
  return m?.[1] ?? "";
}

/** Recreates one app container on `hourglass:<sha12>`. The other app containers and the databases are not touched. */
export async function swapApp(target: AppTarget, sha: string, echo: string): Promise<void> {
  if (target.kind === "compose") {
    await must("docker", ["compose", "-f", COMPOSE_FILE, "--profile", "app", "up", "--detach", "--no-deps", target.name], {
      env: { [target.tagVar]: tagOf(sha) },
      echo,
    });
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
  throw new Error(`${url}/api/health not healthy on ${tagOf(sha)} within ${timeoutMs / 1000}s (last: ${last})`);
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
 */
export async function smokeTest(url: string, env: string, sha: string, echo: string, root = PROJECT_ROOT, allowWrites = false): Promise<void> {
  await must(join(PROJECT_ROOT, "node_modules", ".bin", "playwright"), ["test", "--config", join(root, "playwright.smoke.config.ts")], {
    cwd: root,
    env: smokeEnv(url, env, sha, allowWrites),
    echo,
  });
}

/**
 * Starts the image production runs now (`sha`) against the migrated rehearsal copy, published on a 33xx port of
 * 127.0.0.1, so the old app's smoke can run on the new schema before production is touched. Explicit env only (no
 * env file, no compose service): the copy's in-network URL, a fresh auth secret, its own URL for better-auth's
 * origin checks. The port is claimed first (scripts/lib/ports.ts) and docker's bind has the last word: a clash with a
 * process outside the claim registry claims another port. Labelled for the rehearsal sweep.
 */
export async function startOldApp(sha: string, rehearsalDb: string, databaseUrlInNetwork: string): Promise<{ url: string; name: string; stop: () => Promise<void> }> {
  const host = new URL(databaseUrlInNetwork);
  if (host.hostname !== "db-test" || host.pathname !== `/${rehearsalDb}` || !REHEARSAL_NAME.test(rehearsalDb))
    throw new Error(`refusing to start the old app on ${host.hostname}${host.pathname}: only a rehearsal copy on db-test`);
  const name = `hourglass-rehearsal-old-${tagOf(sha)}-${randomBytes(3).toString("hex")}`;
  let last = "";
  const taken = new Set<number>();
  const candidates = candidatePorts();
  for (let attempt = 0; attempt < 20; attempt++) {
    const claim = await claimPort({ ports: candidates.filter((p) => !taken.has(p)) });
    const port = claim.port;
    const url = `http://127.0.0.1:${port}`;
    const r = await run(
      "docker",
      [
        "run", "--detach", "--rm", "--name", name, "--network", NETWORK, "--publish", `127.0.0.1:${port}:3000`,
        "--label", "hourglass.role=rehearsal", "--label", `hourglass.rehearsal-db=${rehearsalDb}`,
        "-e", "DATABASE_URL", "-e", "BETTER_AUTH_SECRET",
        "-e", "NODE_ENV=production", "-e", "PORT=3000", "-e", "HOSTNAME=0.0.0.0", "-e", "APP_ENV=rehearsal",
        "-e", `APP_URL=${url}`, "-e", `BETTER_AUTH_URL=${url}`,
        imageRef(sha),
      ],
      { env: { DATABASE_URL: databaseUrlInNetwork, BETTER_AUTH_SECRET: randomBytes(32).toString("hex") } },
    );
    if (r.code === 0) {
      return {
        url,
        name,
        stop: async () => {
          await run("docker", ["rm", "--force", name]);
          await claim.release();
        },
      };
    }
    await run("docker", ["rm", "--force", name]);
    taken.add(port);
    await claim.release();
    last = (r.err || r.out).trim();
    if (!/port is already allocated|address already in use/i.test(last)) break;
  }
  throw new Error(`could not start ${imageRef(sha)} on the rehearsal copy: ${last}`);
}

/**
 * Boots the new image against a database on the compose network (the rehearsal copy) and returns its health body.
 * The container is throwaway: unique name, labelled with its rehearsal database for sweeping, removed on exit.
 */
export async function bootCheck(sha: string, rehearsalDb: string, databaseUrlInNetwork: string, timeoutMs = 60_000): Promise<Health> {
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
      if (m?.[1] === "200") return JSON.parse(m[2]!) as Health;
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
