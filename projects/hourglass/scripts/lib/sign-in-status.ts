import { PART_SETTINGS, type SignInPart } from "../../src/lib/sign-in";

/**
 * What `pnpm pipeline status` says about signing in: each part the product has and the environment has no settings for.
 * `/api/health` is public and doesn't name the settings. All of a part's are missing then: with half of them no app starts.
 */
export function signInProblems(signIn: unknown): string | null {
  if (typeof signIn !== "object" || signIn === null) return null;
  const off = (Object.keys(PART_SETTINGS) as SignInPart[]).filter((part) => (signIn as Record<string, unknown>)[part] === "not configured");
  return off.length === 0 ? null : `sign-in: ${off.map((part) => `${part} not configured (${PART_SETTINGS[part].join(", ")})`).join(", ")}`;
}

/** The same for the app on a port of this machine. Null when it doesn't answer, or is an image that predates the field. */
export async function signInStatus(port: number): Promise<string | null> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1500) });
    return signInProblems(((await res.json()) as { signIn?: unknown }).signIn);
  } catch {
    return null;
  }
}
