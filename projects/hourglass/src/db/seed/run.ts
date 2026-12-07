import type { Db } from "@/server/workspaces";
import { hashPassword, unusablePasswordHash } from "./accounts";
import { generateWorkspaces } from "./generate";
import { assertDevOrThrowawayClient, assertLocalDevClient } from "../target-guard";
import { truncateAppTables, withSeedLock } from "./reset";
import type { WorkspaceSpec } from "./types";
import { type DbSummary, readSummary, writeWorkspace } from "./write";

export type SeedOptions = {
  specs: readonly WorkspaceSpec[];
  /** Every member with a login signs in with this password. Members with `hasLogin: false` get an unusable one. */
  password: string;
  /** Empty every application table first. Without it, a workspace or user that already exists is an error. */
  reset: boolean;
  seed: string;
  /** The injected clock: history ends the day before this instant. */
  now: Date;
};

/**
 * Generates the specs' history and writes it, one seed at a time per database. With `reset: true` it refuses to run
 * unless the client connects to the local development database (`assertLocalDevClient`), so no caller can empty any
 * other. Without `reset` it only adds rows, and still refuses anything but the development database or a throwaway
 * `ci_*`/`preview_*` one (`assertDevOrThrowawayClient`).
 */
export async function seedDatabase(db: Db, opts: SeedOptions): Promise<DbSummary> {
  if (opts.reset) assertLocalDevClient(db.$client);
  else assertDevOrThrowawayClient(db.$client);
  const generated = generateWorkspaces(opts.specs, { seed: opts.seed, now: opts.now });
  const shared = await hashPassword(opts.password);
  const hashes = new Map<string, string>();
  for (const gen of generated) {
    for (const u of gen.users) hashes.set(u.id, u.hasLogin ? shared : await unusablePasswordHash());
  }
  return withSeedLock(db, async () => {
    if (opts.reset) await truncateAppTables(db);
    for (const gen of generated) await writeWorkspace(db, gen, hashes);
    return readSummary(db);
  });
}
