// CLK-471: accounts, teams and the app shell can be taken into another product only while they import no file of the
// time tracker. BASE lists them, and everything else is the product's. A product fills them in through src/config/ and
// src/db/product-columns.ts. KNOWN holds the links that are left, each with the part of CLK-471 that removes it: a new
// link fails, and so does an entry that is no longer there, so the list only shrinks.
import { describe, expect, it } from "vitest";
import { HOME_HREF } from "@/config/home";
import { clausesFrom, importsOf, isTest, read, resolveImport, under } from "./support/module-boundary";

// A folder ends in "/".
const BASE = [
  "src/app/(app)/actions.ts",
  "src/app/(app)/error.tsx",
  "src/app/(app)/layout.tsx",
  "src/app/(app)/loading.tsx",
  "src/app/(app)/not-found.tsx",
  "src/app/(app)/profile/",
  "src/app/(app)/settings/",
  "src/app/(app)/team/",
  "src/app/(auth)/",
  "src/app/(marketing)/",
  "src/app/account/",
  "src/app/api/csp-report/",
  "src/app/api/health/",
  "src/app/api/mailbox/",
  "src/app/api/session/renew/",
  "src/app/error.tsx",
  "src/app/global-error.tsx",
  "src/app/invite/",
  "src/app/layout.tsx",
  "src/app/not-found.tsx",
  "src/app/welcome/",
  "src/components/brand/",
  "src/components/dates/",
  "src/components/error-boundary-view.tsx",
  "src/components/layout/",
  "src/components/marketing/",
  "src/components/not-found-view.tsx",
  "src/components/shell/",
  "src/components/status-page.tsx",
  "src/components/team/",
  "src/components/theme-provider.tsx",
  "src/components/ui/",
  "src/components/workspaces/",
  "src/db/client.ts",
  "src/db/schema/app-meta.ts",
  "src/db/schema/auth.ts",
  "src/db/schema/billing-fake.ts",
  "src/db/schema/billing.ts",
  "src/db/schema/email-outbox.ts",
  "src/db/schema/login-attempts.ts",
  "src/db/schema/workspaces.ts",
  "src/db/target-guard.ts",
  "src/instrumentation-client.ts",
  "src/instrumentation-node.ts",
  "src/instrumentation.ts",
  "src/lib/action-failure.ts",
  "src/lib/app-origin.ts",
  "src/lib/billing/",
  "src/lib/csp.ts",
  "src/lib/csv.ts",
  "src/lib/dates/",
  "src/lib/error-log.ts",
  "src/lib/format/",
  "src/lib/host-gate.ts",
  "src/lib/initials.ts",
  "src/lib/input.ts",
  "src/lib/last-workspace.ts",
  "src/lib/login-input.ts",
  "src/lib/money/",
  "src/lib/names.ts",
  "src/lib/own-path.ts",
  "src/lib/password-changed.ts",
  "src/lib/rate-limit-profile.ts",
  "src/lib/save-file.ts",
  "src/lib/self-request.ts",
  "src/lib/session-renewal.ts",
  "src/lib/shown-workspace.ts",
  "src/lib/sign-in.ts",
  "src/lib/team-list.ts",
  "src/lib/text.ts",
  "src/lib/theme.ts",
  "src/lib/too-many-attempts.ts",
  "src/lib/utils.ts",
  "src/proxy.ts",
  "src/server/account-deletion.ts",
  "src/server/account-emails.ts",
  "src/server/account.ts",
  "src/server/auth-password.ts",
  "src/server/auth-routes.ts",
  "src/server/auth.ts",
  "src/server/billing/",
  "src/server/context.ts",
  "src/server/credential-stamp.ts",
  "src/server/csp-report.ts",
  "src/server/current-role.ts",
  "src/server/email-proof.ts",
  "src/server/email/",
  "src/server/error-context.ts",
  "src/server/expiring-store.ts",
  "src/server/export/send-file.ts",
  "src/server/health.ts",
  "src/server/invites.ts",
  "src/server/last-workspace.ts",
  "src/server/links.ts",
  "src/server/mailer.ts",
  "src/server/members.ts",
  "src/server/paging.ts",
  "src/server/pg-errors.ts",
  "src/server/password-reset.ts",
  "src/server/plan.ts",
  "src/server/rate-limit.ts",
  "src/server/request.ts",
  "src/server/reserved-email.ts",
  "src/server/roles.ts",
  "src/server/search.ts",
  "src/server/session-cookie.ts",
  "src/server/sessions.ts",
  "src/server/sign-in-methods.ts",
  "src/server/signup.ts",
  "src/server/steady-answer.ts",
  "src/server/team.ts",
  "src/server/workspace-deletion.ts",
  "src/server/workspace-purge.ts",
  "src/server/workspaces.ts",
];
/** The product's files inside a base folder: the download of one's entries, and the workspace's rates and currency. */
const PRODUCT_IN_BASE = [
  "src/app/(app)/profile/download-entries.tsx",
  "src/app/(app)/profile/export/route.ts",
  "src/app/(app)/settings/actions.ts",
  "src/app/(app)/settings/billing-section.tsx",
  "src/app/(app)/settings/currency-form.tsx",
];
/** What a product writes for the base to import. */
const FILL_INS = ["src/config/", "src/db/product-columns.ts"];
/** Every table under one name, the product's too: an import from it counts as one from the file that declares the name. */
const SCHEMA = "src/db/schema/index.ts";
/** Who may take all of it as one object (`import * as`), and why. Elsewhere that would reach every product table unseen. */
const WHOLE_SCHEMA: Record<string, string> = {
  "src/db/client.ts": "the database client is built from every table, the product's too, so that queries are typed",
};

const KNOWN: Record<string, string> = {
  "src/app/(app)/layout.tsx -> src/app/(app)/tracker/actions.ts": "part 3, HeaderSlot",
  "src/app/(app)/layout.tsx -> src/components/tracker/header-timer.tsx": "part 3, HeaderSlot",
  "src/app/(app)/layout.tsx -> src/lib/stop-intent.ts": "part 3, HeaderSlot",
  "src/app/(app)/profile/page.tsx -> src/app/(app)/profile/download-entries.tsx": "part 3, ProfileSlot",
  "src/app/(app)/settings/page.tsx -> src/app/(app)/settings/billing-section.tsx": "part 3, SettingsSlot",
  "src/app/api/health/route.ts -> src/server/tombstone-purge.ts": "part 3, jobs",
  "src/instrumentation-node.ts -> src/server/tombstone-purge.ts": "part 3, jobs",
  "src/server/workspace-purge.ts -> src/db/schema/billable-rates.ts": "part 3, jobs: the product lists its tables to purge",
  "src/server/workspace-purge.ts -> src/db/schema/clients-projects.ts": "part 3, jobs: the product lists its tables to purge",
  "src/server/workspace-purge.ts -> src/db/schema/tags.ts": "part 3, jobs: the product lists its tables to purge",
  "src/server/workspace-purge.ts -> src/db/schema/time-entries.ts": "part 3, jobs: the product lists its tables to purge",
  "src/server/workspace-purge.ts -> src/db/schema/time-entry-tombstones.ts": "part 3, jobs: the product lists its tables to purge",
  "src/server/workspace-purge.ts -> src/server/tombstone-purge.ts": "part 3, jobs",
};

const within = (list: readonly string[], file: string) => list.some((entry) => (entry.endsWith("/") ? file.startsWith(entry) : file === entry));
const isBase = (file: string) => within(BASE, file) && !within(PRODUCT_IN_BASE, file);

const all = under("src").filter((file) => !isTest(file));
const files = new Set(all);

/** The schema file that declares each exported name. */
const declaredIn = new Map(
  all
    .filter((file) => file.startsWith("src/db/schema/") && file !== SCHEMA)
    .flatMap((file) => [...read(file).matchAll(/^export (?:const|type|function|interface|enum|class) (\w+)/gm)].map((m): [string, string] => [m[1] ?? "", file])),
);

/** Where one `import … from "@/db/schema"` or `export … from` leads, in `file`. */
function schemaTargets(file: string, { keyword, clause }: { keyword: string; clause: string }): string[] {
  if (keyword === "import" && file in WHOLE_SCHEMA && /^\*\s+as\s+\w+$/.test(clause)) return [];
  const braces = /^(type\s+)?\{([^}]*)\}$/.exec(clause);
  if (!braces) return [SCHEMA];
  const names = (braces[2] ?? "").split(",").map((n) => n.trim().replace(/^type\s+/, "").split(/\s+/)[0] ?? "");
  return names.filter(Boolean).map((name) => declaredIn.get(name) ?? `${SCHEMA}#${name}`);
}

/** "file -> product file" for each import or re-export of `file` that leaves the base. */
function linksOf(file: string, code: string, known: ReadonlySet<string> = files): string[] {
  const leadsTo = (spec: string) => resolveImport(spec, file, known);
  const targets = importsOf(code).map(leadsTo).filter((t): t is string => t !== null);
  const clauses = clausesFrom(code).filter((c) => leadsTo(c.spec) === SCHEMA);
  // A way into the whole schema that names nothing: `import()`, or an import for its effect.
  const unnamed = targets.filter((t) => t === SCHEMA).length > clauses.length;
  const reached = [...targets.filter((t) => t !== SCHEMA), ...clauses.flatMap((c) => schemaTargets(file, c)), ...(unnamed ? [SCHEMA] : [])];
  return [...new Set(reached.filter((t) => !isBase(t) && !within(FILL_INS, t)).map((t) => `${file} -> ${t}`))];
}

function problems(base: readonly string[], links: readonly string[], known: Record<string, string>): string[] {
  if (base.length === 0) return ["no base file found"];
  return [
    ...links.filter((link) => !(link in known)).map((link) => `${link}: a base file can't import a product file; move what is shared into a base file, or take the choice from src/config/`),
    ...Object.keys(known).filter((link) => !links.includes(link)).map((link) => `${link}: no longer there, delete it from KNOWN`),
  ];
}

const base = all.filter(isBase);

describe("the base knows nothing about the product (CLK-471)", () => {
  it("imports no product file but the ones KNOWN still holds", () => {
    expect(problems(base, base.flatMap((file) => linksOf(file, read(file))), KNOWN)).toEqual([]);
  });

  it("lists only files that exist", () => {
    expect([...BASE, ...PRODUCT_IN_BASE].filter((entry) => !all.some((file) => within([entry], file)))).toEqual([]);
  });

  it.each([
    ["an import", 'import { createTag } from "@/server/tags";', "src/server/tags.ts"],
    ["a re-export", 'export { createTag } from "./tags";', "src/server/tags.ts"],
    ["a re-export of all", 'export * from "./tags";', "src/server/tags.ts"],
    ["a type import", 'import type { Tag } from "./tags";', "src/server/tags.ts"],
    ["a lazy import", 'const tags = await import("@/server/tags");', "src/server/tags.ts"],
    ["an import with a comment before the path", 'import { createTag } from /* why */ "@/server/tags";', "src/server/tags.ts"],
    ["a re-export with a line comment before the path", 'export * from // why\n"./tags";', "src/server/tags.ts"],
    ["a product table with a comment before the path", 'import { tags } from /* why */ "@/db/schema";', "src/db/schema/tags.ts"],
    ["a product table", 'import { timeEntries, user } from "@/db/schema";', "src/db/schema/time-entries.ts"],
    ["a product table passed on", 'export { tags as labels } from "@/db/schema";', "src/db/schema/tags.ts"],
    ["the whole schema passed on", 'export * from "@/db/schema";', "src/db/schema/index.ts"],
    ["the whole schema under a name", 'import * as schema from "@/db/schema";', "src/db/schema/index.ts"],
    ["the whole schema under a name, as a type", 'import type * as schema from "@/db/schema";', "src/db/schema/index.ts"],
    ["the whole schema passed on under a name", 'export * as schema from "@/db/schema";', "src/db/schema/index.ts"],
  ])("reports a planted %s", (_name, code, target) => {
    expect(linksOf("src/server/planted.ts", code)).toEqual([`src/server/planted.ts -> ${target}`]);
  });

  it("allows base files, what a product writes for the base, and packages", () => {
    const code = [
      'import { user, workspaces } from "@/db/schema";',
      'import { PRIMARY_NAV } from "@/config/navigation";',
      'import { userColumns } from "@/db/product-columns";',
      'import { nameContains } from "./search";',
      'import { eq } from "drizzle-orm";',
    ].join("\n");
    expect(linksOf("src/server/planted.ts", code, new Set([...files, "src/db/product-columns.ts"]))).toEqual([]);
  });

  it("lets the files it names take the whole schema, and none of them pass it on", () => {
    for (const file of Object.keys(WHOLE_SCHEMA)) {
      expect(clausesFrom(read(file)).some((c) => c.keyword === "import" && c.clause.startsWith("* as ") && resolveImport(c.spec, file, files) === SCHEMA), `${file} takes no whole schema: delete it from WHOLE_SCHEMA`).toBe(true);
      expect(linksOf(file, 'export * as schema from "@/db/schema";')).toEqual([`${file} -> ${SCHEMA}`]);
    }
  });

  it("writes the home page in no base file: it is HOME_HREF of src/config/home.ts", () => {
    const written = new RegExp(`["'\`]${HOME_HREF}(?![\\w-])`);
    expect(base.filter((file) => written.test(read(file)))).toEqual([]);
  });

  it("keeps src/config/home.ts free of imports, because the proxy loads it", () => {
    expect(importsOf(read("src/config/home.ts"))).toEqual([]);
  });

  it("keeps zod out of src/config/preferences.ts and all it loads, because client bundles load it", () => {
    const packages = new Set<string>();
    const seen = new Set<string>();
    const walk = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      for (const spec of importsOf(read(file))) {
        const target = resolveImport(spec, file, files);
        if (target) walk(target);
        else packages.add(spec);
      }
    };
    walk("src/config/preferences.ts");
    expect([...packages].filter((name) => name === "zod" || name.startsWith("zod/"))).toEqual([]);
  });

  it("fails on a KNOWN entry that is gone, and when there is no base file", () => {
    expect(problems(["src/proxy.ts"], [], { "a -> b": "part 2" })).toEqual(["a -> b: no longer there, delete it from KNOWN"]);
    expect(problems([], [], {})).toEqual(["no base file found"]);
  });
});
