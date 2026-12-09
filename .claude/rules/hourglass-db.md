---
paths: ["projects/hourglass/scripts/**", "projects/hourglass/src/db/**", "projects/hourglass/tests/e2e/fixtures/**"]
---
# Database targets (Hourglass)
- Every script that connects to a database it did not create judges the URL first with `assertDbTarget(url, spec)` from `src/db/target-guard.ts`, using a spec from `scripts/lib/db-targets.ts` (`TESTING_SERVER_DB`, `CI_DB`). The client library takes `?host=`, `?port=`, `?database=`, `%xx` names, multiple hosts and `PG*` variables over the URL, so the guard refuses all of them and checks what the client resolved.
- A test that can really connect redirects with `?port=1` or a `hg_no_such_db_<hex>` name, never `:54323` in any URL (`tests/unit/no-prod-port-in-connecting-tests.test.ts` fails the file). The production port stays only in non-connecting unit tables.
- Throwaway databases come from `createThrowawayDb`; the e2e gate and the deploy regression never touch `hourglass_test`, `rehearsal_*` copies or port 54323.
