import { expect, test } from "./fixtures/csp";
import { createMigratedThrowawayDb, type MigratedThrowawayDb } from "../../scripts/lib/db";
import { forceServerErrors, logProblems, makeCanaries } from "../../scripts/lib/force-error";
import { CI_E2E_SERVER } from "../../scripts/lib/e2e-server";
import { type RunningServer, startStandalone } from "../../scripts/lib/server";

// CLK-71: a server error is one JSON line with no customer data in it, and the user sees the same digest. This spec
// owns its database and server because it renames tables to make real queries fail.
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

test("a forced server error is one redacted JSON line and the boundary shows its digest", async ({ browser }) => {
  test.setTimeout(120_000);
  const canaries = makeCanaries();
  const startup = server.output().length;
  const context = await browser.newContext();
  const page = await context.newPage();
  const { renderDigest, cookieValues } = await forceServerErrors(page, server.url, db.url, canaries);
  await context.close();

  expect.soft(renderDigest, "the error boundary shows a digest").not.toBeNull();
  const problems = logProblems(server.output().slice(startup), {
    renderDigest,
    canaries: [canaries.email, canaries.name, canaries.password, canaries.text, ...cookieValues],
  });
  expect(problems).toEqual([]);
});
