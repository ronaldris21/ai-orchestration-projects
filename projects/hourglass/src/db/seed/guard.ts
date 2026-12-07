import { localDevTargetProblem } from "../target-guard";

/**
 * Why a destructive seed must not run against this target, or null when it may: APP_ENV is development and the
 * database is the local development one (see `localDevTargetProblem`). The reason never contains the URL.
 */
export function seedBlockedReason(target: { appEnv: string | undefined; databaseUrl: string | undefined }): string | null {
  if (target.appEnv !== "development") {
    return `refusing to seed: it only runs with APP_ENV=development (got "${target.appEnv ?? ""}")`;
  }
  const problem = localDevTargetProblem(target.databaseUrl);
  return problem ? `refusing to seed: ${problem}` : null;
}
