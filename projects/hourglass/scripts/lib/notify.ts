import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { mainCheckout } from "./cd/exec";
import { maskSecrets } from "./env";

/** ai-setup/bin/notify if the team has one, else ai-notify; always also a loud line on stderr. HOURGLASS_NO_NOTIFY=1 skips the tool (stand-in tests). */
export function notify(title: string, message: string): void {
  const safeTitle = maskSecrets(title);
  const safeMsg = maskSecrets(message);
  console.error(`\n!!!!! ${safeTitle}\n!!!!! ${safeMsg}\n`);
  if (process.env.HOURGLASS_NO_NOTIFY === "1") return;
  const bin = join(mainCheckout(), "ai-setup", "bin");
  const tool = ["notify", "ai-notify"].map((n) => join(bin, n)).find((p) => existsSync(p));
  if (tool) spawnSync(tool, [safeTitle, safeMsg], { stdio: "ignore", timeout: 15_000 });
}
