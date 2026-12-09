// Starts the standalone production build on a preview port (3300–3399) with an explicit, minimal environment.
//
// The port is claimed first (scripts/lib/ports.ts), so no other run's stand-in or server takes it. The server then binds
// it and the kernel has the last word: a process outside the claim registry that wins the bind makes the server exit with
// EADDRINUSE before printing "Ready", and we claim another port.
import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { registerCleanup } from "./cleanup";
import { PROJECT_ROOT, maskSecrets } from "./env";
import { candidatePorts, claimPort } from "./ports";
import { TEST_POOL_MAX } from "./test-pools";

export const STANDALONE_SERVER = join(PROJECT_ROOT, ".next", "standalone", "server.js");
/** `output()` is everything the child has printed so far (unmasked: tests that inspect it must not echo it). */
export type RunningServer = { url: string; port: number; child: ChildProcess; stop: () => Promise<void>; output: () => string };
type Outcome = { kind: "ready" } | { kind: "port-in-use" } | { kind: "failed"; reason: string };

function launch(port: number, env: Record<string, string>, quiet: boolean) {
  const child: ChildProcess = spawn(process.execPath, [STANDALONE_SERVER], {
    cwd: join(PROJECT_ROOT, ".next", "standalone"),
    env: { ...env, NODE_ENV: "production", PORT: String(port), HOSTNAME: "127.0.0.1" },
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
  return { child, outcome, stop, output: () => output };
}

/** Only what the app needs. Nothing is inherited from the caller's shell or any .env file. */
export function standaloneEnv(opts: { databaseUrl: string; appEnv: string; rateLimitProfile?: "e2e" }, url: string): Record<string, string> {
  return {
    PATH: process.env.PATH ?? "",
    NODE_ENV: "production",
    APP_ENV: opts.appEnv,
    APP_URL: url,
    BETTER_AUTH_URL: url,
    BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
    DATABASE_URL: opts.databaseUrl,
    DB_POOL_MAX: String(TEST_POOL_MAX.server),
    ...(opts.rateLimitProfile ? { AUTH_RATE_LIMIT_PROFILE: opts.rateLimitProfile } : {}),
  };
}

/**
 * `rateLimitProfile: "e2e"` raises the sign-up limit for a throwaway e2e or preview server (see
 * src/lib/rate-limit-profile.ts). The app refuses to boot with it under any other APP_ENV.
 */
export async function startStandalone(opts: {
  databaseUrl: string;
  appEnv: string;
  rateLimitProfile?: "e2e";
  quiet?: boolean;
  ports?: number[];
}): Promise<RunningServer> {
  if (!existsSync(STANDALONE_SERVER)) throw new Error("no production build: run `pnpm build` first");
  const taken = new Set<number>();
  const candidates = opts.ports ?? candidatePorts();
  for (;;) {
    const claim = await claimPort({ ports: candidates.filter((p) => !taken.has(p)) });
    const port = claim.port;
    const url = `http://127.0.0.1:${port}`;
    const env = standaloneEnv(opts, url);
    const server = launch(port, env, opts.quiet ?? false);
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
      await waitForHealthy(url, server.child);
    } catch (err) {
      await stop();
      throw err;
    }
    return { url, port, child: server.child, stop, output: server.output };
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
