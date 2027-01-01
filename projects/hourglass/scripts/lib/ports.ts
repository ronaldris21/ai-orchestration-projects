// Preview, e2e and stand-in ports (3300–3399) are claimed, not guessed. Every claimant, in every parallel run, takes a
// per-port Postgres session lock (scripts/lib/lock.ts) before it binds the port, and keeps it until it stops. Exactly one
// claimant holds a port at a time, from choosing it until it is released, so the gap between "picked" and "bound", and the
// gap while a container is swapped, can't be used by another run. A port that something outside the claim registry already
// answers on is skipped; the bind that follows still decides any remaining race.
import { connect } from "node:net";
import { PORTS } from "../../src/config/ports";
import { type Lock, LockBusyError, acquireLock } from "./lock";

export const PREVIEW_PORTS = PORTS.previews;

/** Candidate ports in [from, to], starting at a random offset so parallel runs rarely meet at all. */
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
      s.once("timeout", () => setImmediate(() => (s.destroy(), resolve(false))));
      s.once("error", () => resolve(false));
    });
  const [v4, v6] = await Promise.all([probe("127.0.0.1"), probe("::1")]);
  return v4 || v6;
}

export type PortClaim = { port: number; release: () => Promise<void> };

/**
 * Claims the first candidate port that no other claimant holds and nothing answers on. The claim lasts until
 * `release()` or the process dies. On macOS a 127.0.0.1 bind succeeds even when another process listens on 0.0.0.0 or ::
 * for the same port and then steals that process's loopback traffic, which is why a listening port is skipped.
 */
export async function claimPort(opts: { ports?: number[]; listens?: (port: number) => Promise<boolean> } = {}): Promise<PortClaim> {
  const listens = opts.listens ?? somethingListens;
  for (const port of opts.ports ?? candidatePorts()) {
    let lock: Lock;
    try {
      lock = await acquireLock(`port-${port}`);
    } catch (err) {
      if (err instanceof LockBusyError) continue;
      throw err;
    }
    if (await listens(port)) {
      await lock.release();
      continue;
    }
    return { port, release: () => lock.release() };
  }
  throw new Error(`no free port in ${PREVIEW_PORTS.from}-${PREVIEW_PORTS.to}`);
}
