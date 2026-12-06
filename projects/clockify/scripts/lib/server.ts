// Starts the standalone production build on a free preview port (3300–3399) with an explicit, minimal environment.
import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { PROJECT_ROOT, maskSecrets } from "./env";

export const STANDALONE_SERVER = join(PROJECT_ROOT, ".next", "standalone", "server.js");

function portIsFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = createServer();
    srv.once("error", () => resolve(false));
    srv.listen({ port, host: "0.0.0.0", exclusive: true }, () => srv.close(() => resolve(true)));
  });
}

/** A free port in [from, to], starting at a random offset so parallel runs rarely race for the same one. */
export async function findFreePort(from = 3300, to = 3399): Promise<number> {
  const span = to - from + 1;
  const start = Math.floor(Math.random() * span);
  for (let i = 0; i < span; i++) {
    const port = from + ((start + i) % span);
    if (await portIsFree(port)) return port;
  }
  throw new Error(`no free port in ${from}-${to}`);
}

export type RunningServer = { url: string; port: number; child: ChildProcess; stop: () => Promise<void> };

export async function startStandalone(opts: { databaseUrl: string; appEnv: string; port?: number; quiet?: boolean }): Promise<RunningServer> {
  if (!existsSync(STANDALONE_SERVER)) throw new Error("no production build: run `pnpm build` first");
  const port = opts.port ?? (await findFreePort());
  const url = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [STANDALONE_SERVER], {
    cwd: join(PROJECT_ROOT, ".next", "standalone"),
    // Only what the app needs. Nothing is inherited from the caller's shell or any .env file.
    env: {
      PATH: process.env.PATH ?? "",
      NODE_ENV: "production",
      PORT: String(port),
      HOSTNAME: "127.0.0.1",
      APP_ENV: opts.appEnv,
      APP_URL: url,
      BETTER_AUTH_URL: url,
      BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
      DATABASE_URL: opts.databaseUrl,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const forward = (stream: NodeJS.WriteStream) => (chunk: Buffer) => {
    if (!opts.quiet) stream.write(maskSecrets(chunk.toString()));
  };
  child.stdout?.on("data", forward(process.stdout));
  child.stderr?.on("data", forward(process.stderr));

  const stop = () =>
    new Promise<void>((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) return resolve();
      child.once("exit", () => resolve());
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 5000).unref();
    });

  try {
    await waitForHealthy(url, child);
  } catch (err) {
    await stop();
    throw err;
  }
  return { url, port, child, stop };
}

async function waitForHealthy(url: string, child: ChildProcess, timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`server exited with code ${child.exitCode} before becoming healthy`);
    try {
      const res = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(2000) });
      if (res.ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`server at ${url} not healthy within ${timeoutMs}ms`);
}
