import "server-only";

/** Longer than the work behind a form that must not show whether an address has an account. */
export const ANSWER_FLOOR_MS = 500;

/** Runs `work` and settles no earlier than `floorMs` after the call, with its error too. */
export async function noEarlierThan<T>(floorMs: number, work: () => Promise<T>): Promise<T> {
  const floor = new Promise<void>((resolve) => setTimeout(resolve, floorMs));
  try {
    return await work();
  } finally {
    await floor;
  }
}
