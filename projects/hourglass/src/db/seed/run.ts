import type { Db } from "@/server/workspaces";
import { hashPassword, unusablePasswordHash } from "./accounts";
import { generateWorkspaces } from "./generate";
import { truncateAppTables } from "./reset";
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
 * Generates the specs' history and writes it. It does not check where it is pointed: the CLI (scripts/seed.ts) runs the
 * development-only guard first, and tests call this on their own throwaway database.
 */
export async function seedDatabase(db: Db, opts: SeedOptions): Promise<DbSummary> {
  const generated = generateWorkspaces(opts.specs, { seed: opts.seed, now: opts.now });
  const shared = await hashPassword(opts.password);
  const hashes = new Map<string, string>();
  for (const gen of generated) {
    for (const u of gen.users) hashes.set(u.id, u.hasLogin ? shared : await unusablePasswordHash());
  }
  if (opts.reset) await truncateAppTables(db);
  for (const gen of generated) await writeWorkspace(db, gen, hashes);
  return readSummary(db);
}
