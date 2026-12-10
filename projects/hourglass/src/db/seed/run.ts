import { randomBytes } from "node:crypto";
import type { Db } from "@/server/workspaces";
import { assertDevOrThrowawayClient, assertLocalDevClient } from "../target-guard";
import { assertValidSpecs, ensureWorkspaces, type EnsureResult, SeedError, writeAll } from "./ensure";
import { withSeedLock } from "./lock";
import { truncateAppTables } from "./reset";
import type { WorkspaceSpec } from "./types";
import { type DbSummary, readSummary } from "./write";

export type SeedOptions = {
  specs: readonly WorkspaceSpec[];
  /** Every member with a login signs in with this password. Members with `hasLogin: false` get an unusable one. */
  password: string;
  /** The password of members whose spec says `passwordKey: "smoke"`. Without it they get a random one nobody holds. */
  smokePassword?: string;
  /** Empty every application table first. Without it, a workspace that already exists is skipped whole. */
  reset: boolean;
  seed: string;
  /** The injected clock: history ends the day before this instant. */
  now: Date;
};

const passwordsOf = (o: Pick<SeedOptions, "password" | "smokePassword">) => ({ persona: o.password, smoke: o.smokePassword ?? randomBytes(24).toString("hex") });

/**
 * Generates the specs' history and writes it, one seed at a time per database. With `reset: true` it refuses to run
 * unless the client connects to the local development database (`assertLocalDevClient`), so no caller can empty any
 * other. Without `reset` it only adds rows, and still refuses anything but the development database or a throwaway
 * `ci_*`/`preview_*` one (`assertDevOrThrowawayClient`).
 */
export async function seedDatabase(db: Db, opts: SeedOptions): Promise<DbSummary> {
  if (opts.reset) assertLocalDevClient(db.$client);
  else assertDevOrThrowawayClient(db.$client);
  assertValidSpecs(opts.specs);
  const ensure = { specs: opts.specs, seed: opts.seed, now: opts.now, passwords: passwordsOf(opts) };
  return withSeedLock(db, async () => {
    if (opts.reset) await truncateAppTables(db);
    const blocked = (await writeAll(db, ensure)).outcomes.filter((o) => o.result === "blocked").map((o) => o.key);
    if (blocked.length > 0) throw new SeedError(`seed blocked: a login email is already taken in ${blocked.join(", ")}`);
    return readSummary(db);
  });
}

/** `pnpm db:seed:customers`: adds the specs that are missing to the development database (or a throwaway one), under the seed lock. */
export async function addWorkspaces(db: Db, opts: Omit<SeedOptions, "reset">, log?: (line: string) => void): Promise<EnsureResult> {
  assertDevOrThrowawayClient(db.$client);
  return ensureWorkspaces(db, { specs: opts.specs, seed: opts.seed, now: opts.now, passwords: passwordsOf(opts), log });
}
