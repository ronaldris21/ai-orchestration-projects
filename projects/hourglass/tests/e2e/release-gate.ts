// Specs the deploy's release gate (E2E_TARGET=release: the release image on a throwaway database) leaves out, each with
// its reason. CI's `pnpm test:e2e` still runs them.
export const NOT_IN_RELEASE_GATE: Record<string, string> = {
  "error-logging.spec.ts": "starts .next/standalone, which the release export does not have; `pnpm prove:error-log` covers the image",
  "csp-report.spec.ts": "starts .next/standalone to read the server's output, which the release export does not have; CI runs it, and the deploy smoke asserts the real header",
  "hg.spec.ts": "tests the `pnpm hg` tool, not the image; CI runs it on every commit",
  "system-pages-errors.spec.ts": "starts .next/standalone on its own throwaway database, which the release export does not have; CI runs it on every commit",
  "session-isolation.spec.ts": "starts .next/standalone servers, which the release export does not have; CI runs it on every commit",
  "self-request.spec.ts": "starts a .next/standalone server behind another port, which the release export does not have; CI runs it, and the gate itself runs the image behind another port",
  "hg-network.spec.ts": "tests the `pnpm hg` tool, not the image; CI runs it on every commit",
};

export const onReleaseGate = (): boolean => process.env.E2E_TARGET === "release";
