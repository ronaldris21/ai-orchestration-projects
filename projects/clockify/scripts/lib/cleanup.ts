// Cleanup on interrupt: throwaway databases, preview servers and locks register here, and SIGINT/SIGTERM/SIGHUP run
// every registered cleanup (newest first) before the process exits. Normal paths still clean up in `finally`.
const cleanups: Array<() => Promise<void> | void> = [];
let installed = false;

export function registerCleanup(fn: () => Promise<void> | void): () => void {
  cleanups.push(fn);
  install();
  return () => {
    const i = cleanups.indexOf(fn);
    if (i >= 0) cleanups.splice(i, 1);
  };
}

async function runAll() {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    try {
      await fn?.();
    } catch (err) {
      console.error(`cleanup failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

function install() {
  if (installed) return;
  installed = true;
  for (const [sig, code] of [
    ["SIGINT", 130],
    ["SIGTERM", 143],
    ["SIGHUP", 129],
  ] as const) {
    process.once(sig, () => {
      void runAll().finally(() => process.exit(code));
    });
  }
}
