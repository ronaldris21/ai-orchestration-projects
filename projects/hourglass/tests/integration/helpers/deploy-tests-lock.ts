// Test files that run real deploys against a stand-in (deploy-phases, deploy-old-app-rehearsal) hold this lock for
// their whole run, so vitest's parallel files never fight over the `deploy` lock or read each other's holder.
import { type Lock, LockBusyError, acquireLock } from "../../../scripts/lib/lock";

export async function holdDeployTestsLock(timeoutMs = 1_500_000): Promise<Lock> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    try {
      return await acquireLock("deploy-tests");
    } catch (err) {
      if (!(err instanceof LockBusyError) || Date.now() > end) throw err;
      await new Promise((r) => setTimeout(r, 2_000));
    }
  }
}
