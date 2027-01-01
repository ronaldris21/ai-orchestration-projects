// The databases the deploy and the e2e gate may connect to, as specs for src/db/target-guard.ts. Imports only from the guard (its
// type and the testing port) and the ports, which read no file, so the e2e globalSetup can load it from a `git archive` export.
import { PORTS } from "../../src/config/ports";
import { type DbTargetSpec, TESTING_DB_PORT } from "../../src/db/target-guard";

export { TESTING_DB_PORT };
export const PROD_DB_PORT = PORTS.db.production;
export const TESTING_DB_NAME = "hourglass_test";
export const CI_DB_NAME = /^ci_\d{13}_[0-9a-f]{6}$/;
export const REHEARSAL_PREFIX = /^rehearsal_/;

export const TESTING_SERVER_DB: DbTargetSpec = {
  label: "the testing server's",
  ports: [TESTING_DB_PORT],
  names: [TESTING_DB_NAME, CI_DB_NAME],
  refusePorts: [PROD_DB_PORT],
  refuseNames: [REHEARSAL_PREFIX],
};

/**
 * Where throwaway databases are made and dropped from: the testing server's own database and no other name. Advisory locks
 * are per database, so a second allowed name would also let two runs hold "the same" lock.
 */
export const TESTING_ADMIN_DB: DbTargetSpec = { ...TESTING_SERVER_DB, names: [TESTING_DB_NAME] };

export const CI_DB: DbTargetSpec = { ...TESTING_SERVER_DB, label: "a throwaway ci_*", names: [CI_DB_NAME] };
