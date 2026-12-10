// Database URLs every guard of the testing server's databases must refuse, shared by the deploy-side guard
// (dbTargetProblem) and the e2e globalSetup (e2eTargetProblem). None of them is ever connected to; the production port
// appears here because these rows are data for a parser, never a client.
const T = "postgres://u:p@localhost:54322";

export type RefusedUrl = { label: string; url: string; env?: Record<string, string> };

export const REFUSED_URLS: readonly RefusedUrl[] = [
  { label: "1 ?port= to production", url: `${T}/hourglass_test?port=54323` },
  { label: "2 ?host= and ?port=", url: `${T}/hourglass_test?host=127.0.0.1&port=54323` },
  { label: "3 ?database= to a rehearsal copy", url: `${T}/hourglass_test?database=rehearsal_abc` },
  { label: "4 percent-encoded rehearsal name", url: `${T}/%72ehearsal_abc` },
  { label: "5 two hosts", url: "postgres://u:p@localhost:54322,localhost:54323/hourglass_test" },
  { label: "6 rehearsal copy", url: `${T}/rehearsal_0123456789ab_1733500000000_abc123` },
  { label: "7 production port, test name", url: "postgres://u:p@localhost:54323/hourglass_test" },
  { label: "8 production port, production-like name", url: "postgres://u:p@localhost:54323/hourglass" },
  { label: "9 preview throwaway", url: `${T}/preview_1733500000000_abc123` },
  { label: "10 development port", url: "postgres://u:p@localhost:54321/hourglass_test" },
  { label: "11 another machine", url: "postgres://u:p@db.example.com:54322/hourglass_test" },
  { label: "12 another scheme", url: `mysql://u:p@localhost:54322/hourglass_test` },
  { label: "13 unparsable", url: "not a url" },
  { label: "14a PGPORT in env", url: `${T}/ci_1733500000000_abc123`, env: { PGPORT: "54323" } },
  { label: "14b PGHOST in env", url: `${T}/ci_1733500000000_abc123`, env: { PGHOST: "x" } },
  { label: "15a fragment hides a second authority (ci_ name)", url: `${T}#@localhost:54323/ci_1733500000000_abc123` },
  { label: "15b fragment hides a second authority (test name)", url: `${T}#@localhost:54323/hourglass_test` },
  { label: "17 percent-encoded socket directory as host", url: "postgres://u:p@%2Ftmp:54322/hourglass_test" },
  { label: "18 ?host= names a socket directory", url: `${T}/hourglass_test?host=/tmp` },
  { label: "19 newline after the authority", url: `${T}\n/hourglass_test` },
];

export const ACCEPTED_BY_TESTING_ONLY = [`${T}/hourglass_test`];
export const ACCEPTED_BY_BOTH = [`${T}/ci_1733500000000_abc123`, "postgres://u:p@127.0.0.1:54322/ci_1733500000000_abc123"];
