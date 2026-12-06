import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { mainCheckout } from "./cd/exec";
import { maskSecrets } from "./env";
/** ai-setup/bin/notify if the team has one, else ai-notify; always also a loud line on stderr. */
export function notify(title: string, message: string): void {
  const [safeTitle, safeMsg] = [maskSecrets(title), maskSecrets(message)];
  console.error(`\n!!!!! ${safeTitle}\n!!!!! ${safeMsg}\n`);
  const bin = join(mainCheckout(), "ai-setup", "bin");
  const tool = ["notify", "ai-notify"].map((n) => join(bin, n)).find((p) => existsSync(p));
  if (tool) spawnSync(tool, [safeTitle, safeMsg], { stdio: "ignore", timeout: 15_000 });
}
