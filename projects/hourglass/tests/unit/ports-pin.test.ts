// Hourglass's own ports, written out as numbers: the database guards judge by PORTS, and a slip there would make a guard
// accept another environment. A product made from this base has other numbers, so this file stays here (CLK-474).
import { expect, it } from "vitest";
import { PROD_DB_PORT } from "../../scripts/lib/db-targets";
import { PORTS } from "../../src/config/ports";
import { DEV_DB_PORT, TESTING_DB_PORT } from "../../src/db/target-guard";

it("PORTS holds the numbers this machine's environments run on", () => {
  expect(PORTS).toEqual({
    app: { development: 3000, devServer: 3001, testing: 3100, production: 3200 },
    db: { development: 54321, testing: 54322, production: 54323 },
    previews: { from: 3300, to: 3399 },
  });
});

it("the guards judge by the same numbers", () => {
  expect([DEV_DB_PORT, TESTING_DB_PORT, PROD_DB_PORT]).toEqual([54321, 54322, 54323]);
});
