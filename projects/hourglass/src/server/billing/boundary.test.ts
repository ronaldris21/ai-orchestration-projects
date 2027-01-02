import { describe, expect, it } from "vitest";
import { deepImports, importsOf, importTarget, isTest, read, READS_ENV, splitCode } from "../../../tests/unit/support/module-boundary";

// The next product takes these folders as they are (README.md), so they may know nothing about this one, only an
// adapter may know its provider, and the rest of the app may reach the server side only through its index.
const SERVER = "src/server/billing/";
const SHARED = "src/lib/billing/";
const { own, outside } = splitCode([SERVER, SHARED]);

const ALLOWED = /^(server-only|node:(?!(process|module)$)[\w/]+|drizzle-orm(\/[\w-]+)*|zod|@\/db\/schema\/billing|@\/lib\/(money|own-path))$/;
const INDEX = /^src\/server\/billing\/(index(\.\w+)?)?$/;
/** The shared folder is for client code too, so it can't reach the server's. Nobody inside needs the index: it imports them. */
function staysInside(spec: string, file: string): boolean {
  const target = importTarget(spec, file);
  if (spec.includes("${") || INDEX.test(target)) return false;
  return target.startsWith(SHARED) || (target.startsWith(SERVER) && file.startsWith(SERVER));
}
// The test provider's records have a schema file of their own, so that a product can leave both out. Only it reads them.
const ownRecords = (spec: string, file: string) => file === `${SERVER}providers/fake.ts` && spec === "@/db/schema/billing-fake";
const OWN_TABLE = /\bbillingFakeRecords\b|\bbilling_fake_records\b/;
const foreignImports = (code: string, file = `${SERVER}provider.ts`) => importsOf(code).filter((i) => !ALLOWED.test(i) && !ownRecords(i, file) && !staysInside(i, file));
const PRODUCT_WORD = /hourglass|clockify|timer|tracker|billable|timesheet|time[ _-]?entr/i;
const PROVIDER_WORD = /stripe|paddle/i;
// The index passes the adapters on to the product's `plan.ts`, which picks one.
const mayNameProvider = (file: string) => file === `${SERVER}settings.ts` || file === `${SERVER}index.ts` || PROVIDER_WORD.test(file.split("/").at(-1) ?? "");
const TABLE = /\bbilling(Checkouts|OpenCheckouts|Subscriptions|Events)\b|\bbilling_(checkouts|open_checkouts|subscriptions|events|sync_seq)\b/;

describe("the billing folders know nothing about the product", () => {
  it("finds the files it guards", () => {
    expect(own).toEqual(expect.arrayContaining([`${SERVER}provider.ts`, `${SERVER}settings.ts`, `${SERVER}checkout.ts`, `${SERVER}providers/fake.ts`, `${SHARED}types.ts`, `${SHARED}plan.ts`]));
    expect(outside.length).toBeGreaterThan(200);
  });

  it.each(own)("%s", (file) => {
    const code = read(file);
    expect(foreignImports(code, file)).toEqual([]);
    expect(code).not.toMatch(PRODUCT_WORD);
    expect(code).not.toMatch(READS_ENV);
    if (!mayNameProvider(file)) expect(code).not.toMatch(PROVIDER_WORD);
  });
});

describe("the rest of the app", () => {
  it("imports only the index", () => {
    expect(outside.filter((f) => deepImports(read(f), f, SERVER).length > 0)).toEqual([]);
  });

  // Two lists name tables and have no query on them: what the workspace purge leaves to the database, each with its
  // reason, and what the app's database role may do less than usual.
  it("never names the tables, except as a key in the purge's list and in the role's grants", () => {
    const keys: Record<string, RegExp> = {
      "src/server/workspace-purge.ts": /^ {2}billing_(checkouts|open_checkouts|subscriptions): "[^"\n]+",$/gm,
      "scripts/lib/app-role.ts": /^ {4}billing_open_checkouts: \[("(SELECT|INSERT|DELETE)"(, )?)+\],$/gm,
    };
    const withoutKeys = (f: string) => (keys[f] ? read(f).replace(keys[f], "") : read(f));
    expect(outside.filter((f) => !isTest(f) && !f.startsWith("src/db/schema/") && (TABLE.test(withoutKeys(f)) || OWN_TABLE.test(read(f))))).toEqual([]);
  });
});

describe("the scans see what they should", () => {
  it.each([
    'import { a } from "@/server/auth";',
    'import { a } from "@/lib/error-log";',
    'import { db } from "@/db/client";',
    'import { a } from "@/db/schema";',
    'import { a } from "../auth";',
    'import { a } from "./../auth";',
    'import { a } from "./providers/../../auth";',
    'export * from "@/config/billing";',
    'import Stripe from "stripe";',
    'import { env } from "node:process";',
    'import { createRequire } from "node:module";',
    'const a = await import("@/server/auth");',
    "const a = await import(`@/server/${name}`);",
    "const a = await import(name);",
    "const a = await import(`./${name}`);",
    "const a = require('next/server');",
    'import {\n  a,\n} from "next/headers";',
  ])("a foreign import: %s", (code) => {
    expect(foreignImports(code)).toHaveLength(1);
  });

  it.each([
    'import "server-only";',
    'import { a } from "node:crypto";',
    'import { a } from "drizzle-orm/pg-core";',
    'import { z } from "zod";',
    'import { a } from "@/db/schema/billing";',
    'import { a } from "@/lib/billing/plan";',
    'import { a } from "@/lib/money";',
    'export type { A } from "./provider";',
  ])("an allowed import: %s", (code) => {
    expect(foreignImports(code)).toEqual([]);
  });

  // An adapter lives in providers/ and needs what is one folder up. The index stays out: it imports the adapters.
  it.each([
    [`${SERVER}provider.ts`, "./settings", true],
    [`${SERVER}provider.ts`, "./providers/fake", true],
    [`${SERVER}provider.ts`, "../../lib/billing/plan", true],
    [`${SERVER}providers/fake.ts`, "../provider", true],
    [`${SERVER}providers/fake.ts`, "./fake-pages", true],
    [`${SERVER}providers/fake.ts`, "@/server/billing/provider", true],
    [`${SERVER}provider.ts`, "../auth", false],
    [`${SERVER}provider.ts`, "../billing-notes", false],
    [`${SERVER}providers/fake.ts`, "../../auth", false],
    [`${SERVER}providers/fake.ts`, "..", false],
    [`${SERVER}providers/fake.ts`, "../", false],
    [`${SERVER}providers/fake.ts`, "../index", false],
    [`${SERVER}providers/fake.ts`, "../index.ts", false],
    [`${SHARED}plan.ts`, "./types", true],
    [`${SHARED}plan.ts`, "@/server/billing/store", false],
    [`${SHARED}plan.ts`, "../../server/billing/store", false],
    [`${SERVER}providers/fake.ts`, "@/server/billing", false],
    [`${SERVER}providers/fake.ts`, "@/server/billing/index", false],
    [`${SERVER}provider.ts`, "./index", false],
    [`${SERVER}providers/fake.ts`, "@/db/schema/billing-fake", true],
    [`${SERVER}providers/stripe.ts`, "@/db/schema/billing-fake", false],
    [`${SERVER}checkout.ts`, "@/db/schema/billing-fake", false],
  ])("in %s, %s is allowed: %s", (file, spec, allowed) => {
    expect(foreignImports(`import { a } from "${spec}";`, file)).toEqual(allowed ? [] : [spec]);
  });

  it.each(["// Hourglass", "startTimer()", "billable", "a time entry", "time_entries", "timeEntries"])("a product word: %s", (code) => {
    expect(code).toMatch(PRODUCT_WORD);
  });

  it.each(["workspaceId", "setTimeout(run, 5)", "billing"])("not a product word: %s", (code) => {
    expect(code).not.toMatch(PRODUCT_WORD);
  });

  it("a provider's name, outside its adapter, the settings and the index", () => {
    expect("new Stripe()").toMatch(PROVIDER_WORD);
    expect([`${SERVER}settings.ts`, `${SERVER}index.ts`, `${SERVER}providers/stripe-http.ts`, `${SERVER}providers/paddle.ts`].every(mayNameProvider)).toBe(true);
    expect([`${SERVER}store.ts`, `${SERVER}provider.ts`, `${SERVER}providers/fake.ts`, `${SHARED}settings.ts`].some(mayNameProvider)).toBe(false);
  });

  it.each(["process.env.A", "process?.env", 'process["env"]', "const { env } = process;", "globalThis.process.env"])("a read of the environment: %s", (code) => {
    expect(code).toMatch(READS_ENV);
  });

  it.each([
    ["src/app/page.tsx", 'import { a } from "@/server/billing/store";'],
    ["src/server/plan.ts", 'import { a } from "./billing/store";'],
    ["tests/unit/a.test.ts", 'import { a } from "../../src/server/billing/store";'],
    ["src/server/plan.ts", 'export * from "@/server/billing/store";'],
    ["src/lib/a.ts", 'const a = await import("../server/billing/store");'],
  ])("an import past the index, in %s: %s", (file, code) => {
    expect(deepImports(code, file, SERVER)).toHaveLength(1);
  });

  it.each([
    ["src/server/plan.ts", 'import { a } from "@/server/billing";'],
    ["src/server/plan.ts", 'import { a } from "./billing";'],
    ["src/lib/a.ts", 'import { a } from "./billing/plan";'],
    ["src/app/page.tsx", 'import { A } from "@/components/billing/plan-summary";'],
  ])("no import past the index, in %s: %s", (file, code) => {
    expect(deepImports(code, file, SERVER)).toEqual([]);
  });

  it.each(["db.insert(billingFakeRecords)", "from billing_fake_records"])("the test provider's table: %s", (code) => {
    expect(code).toMatch(OWN_TABLE);
  });

  it.each(["db.select().from(billingSubscriptions)", "sql`delete from billing_events`", "tx.delete(billingOpenCheckouts)", "from billing_open_checkouts", "nextval('billing_sync_seq')"])("a table: %s", (code) => {
    expect(code).toMatch(TABLE);
  });
});
