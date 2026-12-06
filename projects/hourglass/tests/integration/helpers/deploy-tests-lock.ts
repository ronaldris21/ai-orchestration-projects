// Test files that run real deploys against a stand-in (deploy-phases, deploy-old-app-rehearsal) hold this lock for
// their whole run, so one run's two heavy files (image builds, DB restores, 60 s holds) never overload each other and
// starve the lock heartbeat. The name is per run: every worker of one vitest run shares process.ppid, and no other
// run does, so parallel CI runs never wait on each other (CLK-66).
import { type Lock, LockBusyError, acquireLock } from "../../../scripts/lib/lock";

export async function holdDeployTestsLock(timeoutMs = 1_500_000): Promise<Lock> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    try {
      return await acquireLock(`deploy-tests-${process.ppid}`);
    } catch (err) {
      if (!(err instanceof LockBusyError) || Date.now() > end) throw err;
      await new Promise((r) => setTimeout(r, 2_000));
    }
  }
}
