// CLK-305. `riskPaths` decides which tickets need an approved plan before code. It stays right only while every entry
// names a real file and every file or folder that appears beside a listed one gets a decision, so both fail here.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { PROJECT_ROOT } from "./env";

/** Entries with no file yet, each with the ticket that adds it. An `ai-setup/` row may outlive that: the file arrives by tooling sync. */
const PENDING: Record<string, string> = {
  ".github/": "CLK-251",
  "ai-setup/bin/ai-merge": "CLK-241",
  "ai-setup/bin/ai-ci-record": "CLK-244",
};

/** Beside a listed file, and not listed: a normal review and CI catch an average mistake here. A folder ends in `/`. */
const HARMLESS: Record<string, string[]> = {
  "Reads and writes rows of the session's own workspace; integration tests cover who sees which rows": [
    "src/server/calendar-entries.ts",
    "src/server/catalog-common.ts",
    "src/server/clients.ts",
    "src/server/dashboard.ts",
    "src/server/entry-copy.ts",
    "src/server/entry-history.ts",
    "src/server/entry-overlap.ts",
    "src/server/entry-refs.ts",
    "src/server/entry-row.ts",
    "src/server/paging.ts",
    "src/server/pg-errors.ts",
    "src/server/picker-catalog.ts",
    "src/server/project-page.ts",
    "src/server/projects.ts",
    "src/server/reports.ts",
    "src/server/search.ts",
    "src/server/tags.ts",
    "src/server/team.ts",
    "src/server/time-entries.ts",
    "src/server/time-entry-input.ts",
    "src/server/timesheet.ts",
  ],
  "Formats the rows the report queries return, which scope them by role; reports-export tests cover a member's file and formulas": [
    "src/server/export/",
  ],
  "The text of the last-workspace cookie: what opens from it is checked against membership by src/server/last-workspace.ts, which is listed": [
    "src/lib/last-workspace.ts",
  ],
  "Words of the messages about an account; the link in them, and who gets one, come from password-reset.ts and links.ts, which are listed": [
    "src/server/account-emails.ts",
  ],
  "Holds the login limiter's counts: it has its own tests, and the limits are in rate-limit.ts, which is listed": [
    "src/server/expiring-store.ts",
  ],
  "Worst case is a failed smoke or extra sign-ups; unit-tested": ["src/server/reserved-email.ts", "src/lib/rate-limit-profile.ts"],
  "Turns an entry's `$` on, never off; it shows on the entry, and integration tests cover it. Amounts are in src/lib/money, which is listed": [
    "src/lib/billable.ts",
  ],
  "Times the user's own pending Stop; the server checks session, entry and time, with integration and e2e tests": [
    "src/lib/stop-intent.ts",
  ],
  "Wiring at server start and the error log's line; the limits and the purge it starts are listed": [
    "src/instrumentation.ts",
    "src/instrumentation-node.ts",
  ],
  "Logs and health: a mistake shows, and changes no data": [
    "src/server/csp-report.ts",
    "src/server/error-context.ts",
    "src/server/health.ts",
    "src/lib/error-log.ts",
  ],
  "Screens, forms and layout; every page checks the session again": [
    "src/app/",
    "src/components/",
    "src/config/",
    "src/app/(auth)/layout.tsx",
    "src/app/(auth)/not-set-up.tsx",
    "src/app/(auth)/login/",
    "src/app/(auth)/signup/",
    "src/app/(app)/error.tsx",
    "src/app/(app)/layout.tsx",
    "src/app/(app)/loading.tsx",
    "src/app/(app)/not-found.tsx",
    "src/app/(app)/calendar/",
    "src/app/(app)/clients/",
    "src/app/(app)/dashboard/",
    "src/app/(app)/profile/",
    "src/app/(app)/projects/",
    "src/app/(app)/settings/",
    "src/app/(app)/tags/",
    "src/app/(app)/team/",
    "src/app/(app)/timesheet/",
    "src/app/(app)/tracker/",
  ],
  "Report screens; the export route inside, which hands a team's data out as a file, is listed": ["src/app/(app)/reports/"],
  "Formatting, validation and UI helpers, covered by unit and e2e tests": [
    "src/lib/action-failure.ts",
    "src/lib/calendar/",
    "src/lib/csp.ts",
    "src/lib/csv.ts",
    "src/lib/dates/",
    "src/lib/edited-fields.ts",
    "src/lib/format/",
    "src/lib/initials.ts",
    "src/lib/input.ts",
    "src/lib/names.ts",
    "src/lib/password-changed.ts",
    "src/lib/project-colors.ts",
    "src/lib/projects-list.ts",
    "src/lib/reports/",
    "src/lib/save-file.ts",
    "src/lib/team-list.ts",
    "src/lib/text.ts",
    "src/lib/theme.ts",
    "src/lib/time/",
    "src/lib/timesheet/",
    "src/lib/too-many-attempts.ts",
    "src/lib/utils.ts",
  ],
  "Words, pictures and links of the public pages and the menu": ["src/config/landing.ts", "src/config/legal.ts", "src/config/navigation.tsx"],
  "A retention number; the DELETE that uses it is in tombstone-purge.ts, which is listed": ["src/lib/tombstone-retention.ts"],
  "Names of settings and a sentence; what decides on them, src/server/sign-in-methods.ts, is listed": ["src/lib/sign-in.ts"],
  "Connection limits: a mistake is a slow or refused query, not lost data": ["src/db/client.ts"],
  "Development data and seeded logins; what keeps them off other databases is listed": [
    "src/db/seed/",
    "scripts/seed.ts",
    "scripts/personas-init.ts",
    "scripts/lib/personas.ts",
  ],
  "Thin commands around listed files, or stages that a test pins": [
    "scripts/check-migrations.ts",
    "scripts/migrate.ts",
    "scripts/pipeline.ts",
    "scripts/rebase-migration.ts",
    "scripts/sql/",
    "scripts/lib/ci-stages.ts",
  ],
  "The nightly CI of dev: a mistake is a missed or false report; the CI record and the worktree it uses are listed": ["scripts/lib/nightly.ts"],
  "Builds, tests and previews on throwaway databases: a mistake is a red or odd run": [
    "scripts/build.ts",
    "scripts/check-audit.ts",
    "scripts/check-quality.ts",
    "scripts/deploy-tests-preflight.ts",
    "scripts/e2e.ts",
    "scripts/evidence.ts",
    "scripts/prove-error-log.ts",
    "scripts/test-changed.ts",
    "scripts/visual.ts",
    "scripts/lib/audit-run.ts",
    "scripts/lib/audit.ts",
    "scripts/lib/browser.ts",
    "scripts/lib/ci-args.ts",
    "scripts/lib/ci-queue.ts",
    "scripts/lib/ci-slots-config.ts",
    "scripts/lib/ci-slots.ts",
    "scripts/lib/cleanup.ts",
    "scripts/lib/deploy-test-paths.ts",
    "scripts/lib/dockerfile-env.ts",
    "scripts/lib/e2e-callers.ts",
    "scripts/lib/e2e-server.ts",
    "scripts/lib/fake-lock-session.ts",
    "scripts/lib/force-error.ts",
    "scripts/lib/last-failed.ts",
    "scripts/lib/ports.ts",
    "scripts/lib/preview.ts",
    "scripts/lib/quality.ts",
    "scripts/lib/server.ts",
    "scripts/lib/signup-budget.ts",
    "scripts/lib/test-changed.ts",
    "scripts/lib/test-pools.ts",
    "scripts/lib/visual.ts",
  ],
  "Says whether a local run may reuse a build; CI builds before its browser tests, so a mistake gets past no gate. Its own tests": [
    "scripts/lib/build-stamp.ts",
  ],
  "Reports and measurements": [
    "scripts/csp-report.ts",
    "scripts/measure-migration.ts",
    "scripts/mem-guards.ts",
    "scripts/sample-connections.ts",
    "scripts/lib/csp-smoke.ts",
    "scripts/lib/csp-soak.ts",
    "scripts/lib/health-status.ts",
    "scripts/lib/row-digest.ts",
    "scripts/lib/sign-in-status.ts",
  ],
  "Shared readers of settings, each with its callers' tests": ["scripts/lib/app-urls.ts", "scripts/lib/env.ts"],
  "Says which pids are alive or ours, for locks and previews: it has its own tests, and lock.ts and db.ts are listed": [
    "scripts/lib/proc.ts",
  ],
  "Variables kept from the release gate's tests: the e2e setup also refuses to run if one gets through": [
    "scripts/lib/release-env.ts",
  ],
  "The dev deploy and the launch agent; what a production deploy runs from, and in what order, is in files that are listed": [
    "scripts/lib/cd/develop.ts",
    "scripts/lib/cd/launchd.ts",
  ],
  "Keeps `cd` waiting after it loses its lock: it has its own tests, and lock.ts, which decides who holds it, is listed": [
    "scripts/lib/cd/retake.ts",
  ],
  "Reads each environment's health and notifies; it changes nothing and can't stop a deploy pass, which its tests cover": [
    "scripts/lib/cd/purge-watch.ts",
  ],
  "Arguments, output and session handling around hg; what it may write to is decided and enforced in files that are listed": [
    "scripts/hg.ts",
    "scripts/hg/args.ts",
    "scripts/hg/fields.ts",
    "scripts/hg/output.ts",
    "scripts/hg/personas.ts",
    "scripts/hg/secrets.ts",
    "scripts/hg/session-lock.ts",
    "scripts/hg/settle.ts",
  ],
};

interface Lists {
  riskPaths: string[];
  pending: Record<string, string>;
  harmless: Record<string, string[]>;
}

const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;
const CONFIG = ".ai-setup/config.json";
const UNDECIDED = `add it to riskPaths in ${CONFIG} if an average change there, gone wrong, costs money, someone else's data, sessions, production data or a deploy, or lets a change through a gate, else to HARMLESS in this test with that reason`;
const toolingEntry = (entry: string) => entry.startsWith("ai-setup/");

/** What is wrong with the lists, given the tracked files (project-relative, or repo-relative outside `projects/`). */
function problems({ riskPaths, pending, harmless }: Lists, files: string[]): string[] {
  const exists = (path: string) => (path.endsWith("/") ? files.some((f) => f.startsWith(path)) : files.includes(path));
  const found: string[] = [];
  for (const entry of riskPaths) {
    // A prefix (`src/db/schema` covers that folder), from the start of the path. ai-risk also matches after a `/`,
    // which here would let a namesake elsewhere hide a renamed file.
    const matches = files.some((f) => f.startsWith(entry));
    const ticket = pending[entry];
    if (ticket === undefined && !matches) found.push(`${entry}: matches no file; fix or remove this riskPaths entry in ${CONFIG}`);
    if (ticket !== undefined && matches && !toolingEntry(entry)) found.push(`${entry}: exists now, so remove it from PENDING (${ticket})`);
  }

  // The folders come from the list itself, so none can be forgotten. A folder entry covers all it holds.
  const folders = new Set(riskPaths.filter((e) => !toolingEntry(e) && !e.endsWith("/")).map((e) => dirname(e)));
  const decided = new Set(Object.values(harmless).flat());
  const beside = new Set<string>();
  for (const folder of folders)
    for (const file of files) {
      if (!file.startsWith(`${folder}/`) || TEST_FILE.test(file)) continue;
      const [first = "", ...deeper] = file.slice(folder.length + 1).split("/");
      const child = deeper.length ? `${folder}/${first}/` : file;
      if (!folders.has(child.replace(/\/$/, ""))) beside.add(child);
    }
  for (const child of [...beside].sort())
    if (!decided.has(child) && !riskPaths.some((e) => child.startsWith(e)))
      found.push(`${child}: ${UNDECIDED}`);

  for (const name of decided) if (!exists(name)) found.push(`${name}: HARMLESS names no file; remove the row`);
  return found;
}

/** What git tracks, spelled as ai-risk sees a changed path: this project's files without the `projects/<name>/`. */
function trackedFiles(): string[] {
  const git = (...args: string[]) => execFileSync("git", args, { cwd: PROJECT_ROOT, encoding: "utf8", maxBuffer: 1 << 26 });
  const prefix = git("rev-parse", "--show-prefix").trim();
  return git("ls-files", "-z", "--full-name", ":/")
    .split("\0")
    .flatMap((f) => (f.startsWith(prefix) ? [f.slice(prefix.length)] : f === "" || f.startsWith("projects/") ? [] : [f]));
}

const config = JSON.parse(readFileSync(join(PROJECT_ROOT, ".ai-setup/config.json"), "utf8")) as { riskPaths: string[] };

describe("riskPaths", () => {
  it("names the sign-in, sign-up, CI, export and deploy files CLK-305 added", () => {
    expect(config.riskPaths).toEqual(
      expect.arrayContaining([
        "src/server/request.ts",
        "src/server/sessions.ts",
        "src/server/signup.ts",
        "src/server/rate-limit.ts",
        "src/lib/login-input.ts",
        "src/app/(auth)/actions.ts",
        ".github/",
        "src/server/credential-stamp.ts",
        "src/app/(app)/reports/export/route.ts",
        "scripts/lib/cd/worktree.ts",
        "scripts/lib/cd/exec.ts",
        "scripts/hg/proxy.ts",
        "scripts/hg/driver.ts",
      ]),
    );
  });

  it("matches the tracked files, with a decision for everything beside a listed one", () => {
    expect(problems({ riskPaths: config.riskPaths, pending: PENDING, harmless: HARMLESS }, trackedFiles())).toEqual([]);
  });

  const lists: Lists = {
    riskPaths: ["src/server/sessions.ts", "src/server/rates.ts", "drizzle/", "ai-setup/bin/ai-merge"],
    pending: { "src/server/rates.ts": "CLK-24", "ai-setup/bin/ai-merge": "CLK-241" },
    harmless: { "a reason": ["src/server/tags.ts", "src/server/pages/"] },
  };
  const tree = ["drizzle/0001.sql", "src/server/sessions.ts", "src/server/sessions.test.ts", "src/server/tags.ts", "src/server/pages/a.tsx"];
  const unknown = (name: string) => `${name}: ${UNDECIDED}`;

  it("passes a list that fits its files, a tooling file that arrived early included", () => {
    expect(problems(lists, tree)).toEqual([]);
    expect(problems(lists, [...tree, "ai-setup/bin/ai-merge"])).toEqual([]);
  });

  it.each([
    ["a misspelled entry", { ...lists, riskPaths: [...lists.riskPaths, "drizle/"] }, tree, ["drizle/: matches no file; fix or remove this riskPaths entry in .ai-setup/config.json"]],
    [
      "a renamed listed file, twice",
      lists,
      tree.map((f) => (f === "src/server/sessions.ts" ? "src/server/login-sessions.ts" : f)),
      ["src/server/sessions.ts: matches no file; fix or remove this riskPaths entry in .ai-setup/config.json", unknown("src/server/login-sessions.ts")],
    ],
    ["a new file beside a listed one", lists, [...tree, "src/server/password-reset.ts"], [unknown("src/server/password-reset.ts")]],
    ["a new folder beside a listed one", lists, [...tree, "src/server/billing/charge.ts"], [unknown("src/server/billing/")]],
    ["a harmless name with no file", lists, tree.filter((f) => f !== "src/server/tags.ts"), ["src/server/tags.ts: HARMLESS names no file; remove the row"]],
    [
      "a pending product entry whose file exists",
      lists,
      [...tree, "src/server/rates.ts"],
      ["src/server/rates.ts: exists now, so remove it from PENDING (CLK-24)"],
    ],
  ])("fails on %s", (_name, planted, files, expected) => {
    expect(problems(planted, files)).toEqual(expected);
  });
});
