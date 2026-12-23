import { join } from "node:path";
import { runPreview } from "../../../scripts/lib/preview";

const [root, branch] = process.argv.slice(2);
const code = await runPreview({ root, branch, build: false, serverScript: join(import.meta.dirname, "fake-standalone.mjs"), quiet: true });
process.exit(code);
