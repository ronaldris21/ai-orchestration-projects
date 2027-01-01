// Starts the standalone production build on a preview port (3300–3399) with an explicit, minimal environment.
//
// The port is claimed first (scripts/lib/ports.ts), so no other run's stand-in or server takes it. The server then binds
// it and the kernel has the last word: a process outside the claim registry that wins the bind makes the server exit with
// EADDRINUSE before printing "Ready", and we claim another port.
import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { registerCleanup } from "./cleanup";
import { E2E_SERVER_SETTINGS } from "./e2e-server";
import { PROJECT_ROOT, maskSecrets } from "./env";
import { candidatePorts, claimPort } from "./ports";

export const STANDALONE_SERVER = join(PROJECT_ROOT, ".next", "standalone", "server.js");
/** `output()` is everything the child has printed so far (unmasked: tests that inspect it must not echo it). */
export type RunningServer = { url: string; probeUrl: string; port: number; child: ChildProcess; stop: () => Promise<void>; output: () => string };
type Outcome = { kind: "ready" } | { kind: "port-in-use" } | { kind: "failed"; reason: string };

type StandaloneOpts = {
  databaseUrl: string;
  appEnv: string;
  rateLimitProfile?: "e2e";
  quiet?: boolean;
  ports?: number[];
  /** Another server already sends this database's email. Each has its own secret, so this one could not open a message it took. */
  sharedDatabase?: true;
  /** `*.localhost` name the app is configured under (its `url`, which a browser can open). Node can't resolve such a name, so `probeUrl` stays on 127.0.0.1. */
  host?: string;
  /** The port people reach the app on when it is not the one it listens on, as with a container. The caller forwards it. */
  publishedPort?: number;
  /** A test seam (a stand-in for the Next server). Nothing in production passes it. */
  script?: string;
};

/** Only what the app needs. Nothing is inherited from the caller's shell or any .env file. */
function standaloneEnv(opts: StandaloneOpts, port: number, url: string): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH ?? "",
    ...E2E_SERVER_SETTINGS,
    ...(opts.sharedDatabase ? { EMAIL_TRANSPORT: "" } : {}),
    APP_ENV: opts.appEnv,
    PORT: String(port),
    HOSTNAME: "127.0.0.1",
    APP_URL: url,
    BETTER_AUTH_URL: url,
    BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
    DATABASE_URL: opts.databaseUrl,
    ...(opts.rateLimitProfile ? { AUTH_RATE_LIMIT_PROFILE: opts.rateLimitProfile } : {}),
  };
}

/**
 * Spawns the build with exactly standaloneEnv on a port the caller already claimed. Only startStandalone (which claims
 * it) and `e2e-server.test.ts` (which reads the env through `spawnChild`) call it; that test fails on any other caller.
 */
export function launchStandalone(opts: StandaloneOpts, port: number, spawnChild: typeof spawn = spawn) {
  const quiet = opts.quiet ?? false;
  const probeUrl = `http://127.0.0.1:${port}`;
  const url = `http://${opts.host ?? "127.0.0.1"}:${opts.publishedPort ?? port}`;
  const script = opts.script ?? STANDALONE_SERVER;
  const child: ChildProcess = spawnChild(process.execPath, [script], {
    cwd: dirname(script),
    env: standaloneEnv(opts, port, url),
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  const outcome = new Promise<Outcome>((resolve) => {
    const onData = (stream: NodeJS.WriteStream) => (chunk: Buffer) => {
      const text = chunk.toString();
      output += text;
      if (!quiet) stream.write(maskSecrets(text));
      // Next prints "Ready" only after listen() succeeded on this port.
      if (/\bReady\b/i.test(text)) resolve({ kind: "ready" });
    };
    child.stdout?.on("data", onData(process.stdout));
    child.stderr?.on("data", onData(process.stderr));
    child.once("exit", (code) =>
      resolve(/EADDRINUSE/.test(output) ? { kind: "port-in-use" } : { kind: "failed", reason: `exited with code ${code}: ${maskSecrets(output.slice(-2000))}` }),
    );
    setTimeout(() => resolve({ kind: "failed", reason: "no Ready line within 30s" }), 30_000).unref();
  });
  const stop = () =>
    new Promise<void>((resolve) => {
      unregister();
      if (child.exitCode !== null || child.signalCode !== null) return resolve();
      child.once("exit", () => resolve());
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 5000).unref();
    });
  const unregister = registerCleanup(stop);
  return { url, probeUrl, child, outcome, stop, output: () => output };
}

/**
 * `rateLimitProfile: "e2e"` raises the sign-up limit for a throwaway e2e or preview server (see
 * src/lib/rate-limit-profile.ts). The app refuses to boot with it under any other APP_ENV.
 */
export async function startStandalone(opts: StandaloneOpts): Promise<RunningServer> {
  if (!existsSync(opts.script ?? STANDALONE_SERVER)) throw new Error("no production build: run `pnpm build` first");
  const taken = new Set<number>();
  const candidates = opts.ports ?? candidatePorts();
  for (;;) {
    const claim = await claimPort({ ports: candidates.filter((p) => !taken.has(p)) });
    const port = claim.port;
    const server = launchStandalone(opts, port);
    const { url, probeUrl } = server;
    const stop = async () => {
      await server.stop();
      await claim.release();
    };
    const outcome = await server.outcome;
    if (outcome.kind === "port-in-use") {
      taken.add(port);
      await claim.release();
      continue;
    }
    if (outcome.kind === "failed") {
      await stop();
      throw new Error(`preview server failed on port ${port}: ${outcome.reason}`);
    }
    try {
      await waitForHealthy(probeUrl, server.child);
    } catch (err) {
      await stop();
      throw err;
    }
    return { url, probeUrl, port, child: server.child, stop, output: server.output };
  }
}

async function waitForHealthy(url: string, child: ChildProcess, timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`server exited with code ${child.exitCode} before becoming healthy`);
    try {
      const res = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(2000) });
      if (res.ok) return;
    } catch {
      // not answering yet
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`server at ${url} not healthy within ${timeoutMs}ms`);
}
