import { unstable_rethrow } from "next/navigation";

export const UNREACHABLE = "Couldn't reach the server. Try again.";

/** Runs a server action and turns a thrown network error into a refusal, so the form keeps its input and says why. */
export async function safely<T extends { ok: boolean }>(action: () => Promise<T>): Promise<T | { ok: false; message: string }> {
  try {
    return await action();
  } catch (error) {
    unstable_rethrow(error);
    return { ok: false, message: UNREACHABLE };
  }
}
