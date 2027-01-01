import { randomBytes } from "node:crypto";
import { createMigratedThrowawayDb, type MigratedThrowawayDb } from "../../scripts/lib/db";
import { CI_E2E_SERVER } from "../../scripts/lib/e2e-server";
import { type RunningServer, startStandalone } from "../../scripts/lib/server";
import { parseCsp } from "../../src/lib/csp";
import { expect, test } from "./fixtures/csp";

// CLK-168: a real browser's violation report reaches the collector and becomes one allow-listed log line. This spec owns
// its server (like error-logging.spec.ts) because it reads the server's output.
test.describe.configure({ mode: "serial" });

let db: MigratedThrowawayDb;
let server: RunningServer;

test.beforeAll(async () => {
  db = await createMigratedThrowawayDb("ci");
  server = await startStandalone({ databaseUrl: db.appUrl, ...CI_E2E_SERVER, quiet: true });
});

test.afterAll(async () => {
  await server?.stop();
  await db?.drop();
});

const INLINE_BLOCKED = /"directive":"script-src-elem","blocked":"inline","disposition":"enforce"/;
const violationLines = () => server.output().split("\n").filter((l) => l.includes('"evt":"csp_violation"'));

test.describe("a blocked script on an invite page", () => {
  test.use({ allowCsp: [INLINE_BLOCKED] });

  test("is reported once, with the token path templated away and the token nowhere in the output", async ({ browser }) => {
    const token = randomBytes(24).toString("base64url").slice(0, 32);
    const context = await browser.newContext({ baseURL: server.url });
    const page = await context.newPage();
    await page.route(/\/invite\//, async (route) => {
      const res = await route.fetch();
      const policy = res.headers()["content-security-policy"] ?? "";
      const nonce = parseCsp(policy).get("script-src")?.join(" ").match(/'nonce-([^']+)'/)?.[1];
      expect(nonce, "a nonce on the invite page").toBeDefined();
      await route.fulfill({ response: res, body: (await res.text()).replace("</body>", "<script>window.__pwned=1</script></body>") });
    });
    await page.goto(`/invite/${token}`);
    expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();

    await expect.poll(() => violationLines().length, { timeout: 10_000, message: "a csp_violation line in the server output" }).toBe(1);
    const line = JSON.parse(violationLines()[0]!) as Record<string, unknown>;
    expect(line).toMatchObject({ evt: "csp_violation", path: "/invite/*", blocked: "inline", directive: "script-src-elem", disposition: "enforce", dropped: 0, droppedGlobal: 0 });
    expect(server.output()).not.toContain(token);
    await context.close();
  });
});
