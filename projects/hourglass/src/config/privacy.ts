import "server-only";
// What this product has to settle when a person deletes their account. src/server/account-deletion.ts calls both, in its
// own transaction, and knows nothing of time tracking: another product fills in its own.
import type { Tx } from "@/server/entry-refs";
import { lockUserTimer, stopRunning } from "@/server/time-entries";
import { toWholeSecond } from "@/server/time-entry-input";

/** The first lock of the deletion: no write that this product makes one at a time per person runs beside it. */
export async function lockPersonWork(tx: Tx, userId: string): Promise<void> {
  await lockUserTimer(tx, userId);
}

/** Ends what is still open in the person's name, as of `now` (the database's clock, read under that lock). */
export async function beforePersonLeaves(tx: Tx, userId: string, now: Date): Promise<void> {
  await stopRunning(tx, userId, toWholeSecond(now));
}
