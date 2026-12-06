// Starts the standalone production build on a preview port (3300–3399) with an explicit, minimal environment.
//
// Port allocation is race-free: the server itself binds a candidate port and the kernel
// lets exactly one process win. A loser exits with EADDRINUSE before printing "Ready", and we retry on another port.
import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { registerCleanup } from "./cleanup";
import { PROJECT_ROOT, maskSecrets } from "./env";

export const STANDALONE_SERVER = join(PROJECT_ROOT, ".next", "standalone", "server.js");
export const PREVIEW_PORTS = { from: 3300, to: 3399 } as const;

/** Candidate ports in [from, to], starting at a random offset so parallel runs rarely collide at all. */
export function candidatePorts(from: number = PREVIEW_PORTS.from, to: number = PREVIEW_PORTS.to, rand = Math.random): number[] {
  const span = to - from + 1;
  const start = Math.floor(rand() * span);
  return Array.from({ length: span }, (_, i) => from + ((start + i) % span));
}

/** True when a TCP connect to the port succeeds on 127.0.0.1 or ::1. */
export async function somethingListens(port: number): Promise<boolean> {
  const probe = (host: string) =>
    new Promise<boolean>((resolve) => {
      const s = connect({ host, port });
      s.setTimeout(300);
      s.once("connect", () => (s.destroy(), resolve(true)));
      s.once("timeout", () => (s.destroy(), resolve(false)));
      s.once("error", () => resolve(false));
    });
  const [v4, v6] = await Promise.all([probe("127.0.0.1"), probe("::1")]);
  return v4 || v6;
}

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
  for (const port of opts.ports ?? candidatePorts()) {
    // On macOS a 127.0.0.1 bind succeeds even when another process listens on 0.0.0.0 or :: for the same port, and would
    // then steal that process's loopback traffic. Skip ports where anything already answers on loopback. The bind
    // below is still what decides the race.
    if (await somethingListens(port)) continue;
    const url = `http://127.0.0.1:${port}`;
    // Only what the app needs. Nothing is inherited from the caller's shell or any .env file.
    const env = {
      PATH: process.env.PATH ?? "",
      NODE_ENV: "production",
      APP_ENV: opts.appEnv,
      APP_URL: url,
      BETTER_AUTH_URL: url,
      BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
      DATABASE_URL: opts.databaseUrl,
      ...(opts.rateLimitProfile ? { AUTH_RATE_LIMIT_PROFILE: opts.rateLimitProfile } : {}),
    };
    const server = launch(port, env, opts.quiet ?? false);
    const outcome = await server.outcome;
    if (outcome.kind === "port-in-use") continue;
    if (outcome.kind === "failed") {
      await server.stop();
      throw new Error(`preview server failed on port ${port}: ${outcome.reason}`);
    }
    try {
      await waitForHealthy(url, server.child);
    } catch (err) {
      await server.stop();
      throw err;
    }
    return { url, port, child: server.child, stop: server.stop, output: server.output };
  }
  throw new Error(`no free port in ${PREVIEW_PORTS.from}-${PREVIEW_PORTS.to}`);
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
