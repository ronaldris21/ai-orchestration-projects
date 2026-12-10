import { expect, test } from "@playwright/test";
import { parseCsp, expectedCspMode } from "../../src/lib/csp";
import { cspModeProblems } from "../../scripts/lib/csp-smoke";

// CLK-168: the script CSP a deployed environment sends is the one this commit declares for it. The pipeline runs the
// smoke from `git archive <sha>` (and a rollback from the target's tree), so `expectedCspMode` is the commit's own
// table and the header is read from the wire. Read-only and signed out.

test("the CSP mode is the one this commit declares for SMOKE_ENV", async ({ request }) => {
  const expected = expectedCspMode(process.env.SMOKE_ENV);
  expect(expected, `SMOKE_ENV=${process.env.SMOKE_ENV} has no entry in CSP_MODE_BY_ENV`).not.toBeNull();
  const res = await request.get("/login");
  expect(res.status()).toBe(200);
  expect(cspModeProblems(expected!, { headers: res.headersArray(), html: await res.text() })).toEqual([]);
});

test("a path the proxy skips keeps CLK-84's frame-ancestors", async ({ request }) => {
  const res = await request.get("/icon.svg");
  const csp = res.headersArray().filter((h) => h.name.toLowerCase() === "content-security-policy");
  expect(csp).toHaveLength(1);
  expect(parseCsp(csp[0]!.value).get("frame-ancestors")).toEqual(["'none'"]);
});
