// The databases the deploy and the e2e gate may connect to, as specs for src/db/target-guard.ts. Imports only the guard's
// type, so the e2e globalSetup can load it from a `git archive` export that has no env file.
import { type DbTargetSpec, TESTING_DB_PORT } from "../../src/db/target-guard";

export { TESTING_DB_PORT };
export const PROD_DB_PORT = 54323;
export const TESTING_DB_NAME = "hourglass_test";
/** A throwaway database made by `createThrowawayDb("ci")`: `ci_<epoch ms>_<hex>`. */
export const CI_DB_NAME = /^ci_\d{13}_[0-9a-f]{6}$/;
export const REHEARSAL_PREFIX = /^rehearsal_/;

/** The testing server's main database, or a `ci_*` one (the stand-in deploys use a throwaway as their testing database). */
export const TESTING_SERVER_DB: DbTargetSpec = {
  label: "the testing server's",
  ports: [TESTING_DB_PORT],
  names: [TESTING_DB_NAME, CI_DB_NAME],
  refusePorts: [PROD_DB_PORT],
  refuseNames: [REHEARSAL_PREFIX],
};

/** A throwaway `ci_*` database on the testing server. `hourglass_test` is not allowed: that makes "never against it" a checked rule. */
export const CI_DB: DbTargetSpec = {
  label: "a throwaway ci_*",
  ports: [TESTING_DB_PORT],
  names: [CI_DB_NAME],
  refusePorts: [PROD_DB_PORT],
  refuseNames: [REHEARSAL_PREFIX],
};
