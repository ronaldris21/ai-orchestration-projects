// Cleanup on interrupt: throwaway databases, preview servers and locks register here, and SIGINT/SIGTERM/SIGHUP run
// every registered cleanup (newest first) before the process exits. Normal paths still clean up in `finally`.
import type { ChildProcess } from "node:child_process";

const cleanups: Array<() => Promise<void> | void> = [];
let installed = false;
let shuttingDown = false;

/** True once SIGINT/SIGTERM/SIGHUP started the cleanups: work that finishes after that point is an interrupted run. */
export const isShuttingDown = (): boolean => shuttingDown;

export function registerCleanup(fn: () => Promise<void> | void): () => void {
  cleanups.push(fn);
  install();
  return () => {
    const i = cleanups.indexOf(fn);
    if (i >= 0) cleanups.splice(i, 1);
  };
}

async function runAll() {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    try {
      await fn?.();
    } catch (err) {
      console.error(`cleanup failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

function install() {
  if (installed) return;
  installed = true;
  for (const [sig, code] of [
    ["SIGINT", 130],
    ["SIGTERM", 143],
    ["SIGHUP", 129],
  ] as const) {
    // `on`, not `once`: Ctrl-C reaches us twice (from the terminal's process group and relayed by tsx), and a second
    // signal must not fall through to the default handler and kill us mid-cleanup.
    process.on(sig, () => {
      if (shuttingDown) {
        console.error(`${sig} received again: cleanup is still running and will finish before exit`);
        return;
      }
      shuttingDown = true;
      void runAll().finally(() => process.exit(code));
    });
  }
}

function signalGroup(pgid: number, signal: NodeJS.Signals) {
  try {
    process.kill(-pgid, signal);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ESRCH") throw err;
  }
}

/**
 * For a child spawned `detached: true` (its own process group): on SIGINT/SIGTERM/SIGHUP, SIGTERM the whole group, wait
 * for it to close, and SIGKILL the group after `graceMs`. A stage blocked in `spawnSync` cannot run its own handler, so
 * only the group signal reaches Playwright, the server and their children. Returns the unregister function.
 */
export function killGroupOnCleanup(child: ChildProcess, graceMs = 30_000): () => void {
  const pgid = child.pid;
  let closed = child.exitCode !== null || child.signalCode !== null;
  const done = new Promise<void>((resolve) =>
    child.once("close", () => {
      closed = true;
      resolve();
    }),
  );
  const unregister = registerCleanup(async () => {
    if (closed || pgid === undefined) return;
    signalGroup(pgid, "SIGTERM");
    const timer = setTimeout(() => signalGroup(pgid, "SIGKILL"), graceMs);
    try {
      await done;
    } finally {
      clearTimeout(timer);
    }
  });
  child.once("close", unregister);
  return unregister;
}
