// pnpm test:changed (CLK-243). Run it through pnpm, which puts vitest on PATH.
import { PROJECT_ROOT } from "./lib/env";
import { testChanged } from "./lib/test-changed";

process.exit(testChanged(PROJECT_ROOT));
