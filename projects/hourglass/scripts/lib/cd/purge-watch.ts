// Tells the team when an environment has deleted workspaces that it fails to remove (CLK-445). The app counts them
// itself (`workspacePurge.overdue` in /api/health); this reads that count beside each pass of `pnpm pipeline cd`.
import { type CdEnv, PAIRS } from "./plan";

type WatchDeps = {
  /** The environment's count, or null when it does not answer or does not say. */
  read: (port: number) => Promise<number | null>;
  notify: (title: string, message: string) => void;
};

export async function readOverdue(port: number): Promise<number | null> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(3000) });
    const body = (await res.json()) as { workspacePurge?: { overdue?: unknown } };
    return typeof body.workspacePurge?.overdue === "number" ? body.workspacePurge.overdue : null;
  } catch {
    return null;
  }
}

/** Notifies once per environment, and again after it was fine in between. Never rejects. */
export function createPurgeWatch({ read, notify }: WatchDeps): () => Promise<void> {
  const told = new Set<CdEnv>();
  return async () => {
    for (const { env, port } of PAIRS) {
      const overdue = await read(port);
      if (overdue === 0) told.delete(env);
      if (!overdue || told.has(env)) continue;
      told.add(env);
      try {
        notify(`Hourglass: ${env} fails to remove deleted data`, `${overdue} deleted ${overdue === 1 ? "workspace" : "workspaces"} should be gone by now. docs/operations.md, "Workspace purge", says what to do.`);
      } catch {
        // the deploy loop goes on without its notifier
      }
    }
  };
}
