/** The baseline in tests/e2e/visual/__screenshots__/ was rendered on this platform (Playwright's `{platform}`). */
export const BASELINE_PLATFORM = "darwin";

/** Why the visual suite can't run here, or null. Other platforms render text differently and would fail every shot. */
export function visualPlatformProblem(platform: string): string | null {
  if (platform === BASELINE_PLATFORM) return null;
  return (
    `test:visual needs ${BASELINE_PLATFORM}: the committed baseline in tests/e2e/visual/__screenshots__/${BASELINE_PLATFORM}/ ` +
    `was rendered there, and this machine is ${platform}. Run it, and \`pnpm pipeline ci\`, on the Mac that runs CI.`
  );
}
