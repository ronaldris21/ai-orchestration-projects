// Shared e2e accounts (CLK-42). Sign-ups are rate limited, so instead of signing up in every test, each Playwright worker
// signs up one account and every test in that worker reuses its session (storageState). Isolation comes from a fresh
// workspace per test: the fixture creates it in the throwaway database and makes it the session's active workspace,
// so each test starts from an empty workspace it owns.
//
// Use `test` from here for anything that only needs "a signed-in owner". Keep `signUp()` for tests about signing up
// and for second users (invited members), and log out only from your own account, never this one.
import type { BrowserContextOptions } from "@playwright/test";
import postgres from "postgres";
import { signUp, uniqueEmail } from "../helpers";
import { test as base, withCspCollector } from "./csp";

export { expect } from "@playwright/test";

type StorageState = Exclude<BrowserContextOptions["storageState"], string | undefined>;

export type Account = { userId: string; email: string; name: string; storageState: StorageState };
export type Workspace = { id: string; name: string; userId: string };

type WorkerFixtures = { db: postgres.Sql; account: Account };
type TestFixtures = {
  workspaceName: string | undefined;
  workspace: Workspace;
  addMember: (name: string, role?: "member" | "admin") => Promise<{ userId: string; email: string }>;
};

export const ACCOUNT_NAME = "E2E Owner";

/**
 * Options for a second browser context that starts signed out. Contexts made with `browser.newContext()` inside a test
 * inherit the project's storageState, which this file sets to the shared account.
 */
export const SIGNED_OUT = { storageState: { cookies: [], origins: [] } };

export const test = base.extend<TestFixtures, WorkerFixtures>({
  db: [
    async ({}, provide) => {
      const url = process.env.E2E_DATABASE_URL;
      if (!url) throw new Error("E2E_DATABASE_URL is not set: run e2e tests with `pnpm test:e2e`");
      const sql = postgres(url, { max: 2, onnotice: () => {} });
      await provide(sql);
      await sql.end();
    },
    { scope: "worker" },
  ],

  account: [
    async ({ browser, db }, provide, info) => {
      const { email, name, storageState } = await withCspCollector(browser, [], async () => {
        const page = await browser.newPage({ baseURL: info.project.use.baseURL });
        const signedUp = await signUp(page, { name: ACCOUNT_NAME, workspace: "E2E Home" });
        // Cookies only: no localStorage, so every test still starts as a fresh browser (e.g. no stored theme).
        const { cookies } = await page.context().storageState();
        await page.context().close();
        return { ...signedUp, storageState: { cookies, origins: [] } };
      });
      const [user] = await db<{ id: string }[]>`select id from "user" where email = ${email}`;
      if (!user) throw new Error(`signed up ${email} but found no user row`);
      await provide({ userId: user.id, email, name, storageState });
    },
    { scope: "worker" },
  ],

  /** Name for this test's fresh workspace: `test.use({ workspaceName: "Olga Agency" })`. Defaults to a unique name. */
  workspaceName: [undefined, { option: true }],

  workspace: async ({ account, db, workspaceName, timezoneId }, provide, info) => {
    // Sign-up takes the user's time zone from the browser, so match this test's browser like a fresh sign-up would.
    const timezone = timezoneId ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    const name = workspaceName ?? `WS ${info.testId.slice(0, 8)} ${Date.now().toString(36)}`;
    const ws = await db.begin(async (tx) => {
      // One running timer per user across workspaces: drop any a previous test in this worker left behind.
      await tx`delete from time_entries where user_id = ${account.userId} and ended_at is null`;
      await tx`update "user" set name = ${ACCOUNT_NAME}, timezone = ${timezone}, week_start = default, date_format = default, time_format = default, duration_format = default where id = ${account.userId}`;
      const [row] = await tx<{ id: string }[]>`insert into workspaces (name) values (${name}) returning id`;
      if (!row) throw new Error("workspace insert returned nothing");
      await tx`insert into workspace_members (workspace_id, user_id, role) values (${row.id}, ${account.userId}, 'owner')`;
      await tx`update session set active_workspace_id = ${row.id} where user_id = ${account.userId}`;
      return row;
    });
    await provide({ id: ws.id, name, userId: account.userId });
  },

  /**
   * Puts another person into this test's workspace without a sign-up. They have no password and can't log in: use it
   * when the test only looks at them from the owner's side. A member who logs in still needs signUp() and an invite.
   */
  addMember: async ({ db, workspace }, provide) => {
    await provide(async (name, role = "member") => {
      const email = uniqueEmail("seeded");
      const userId = crypto.randomUUID();
      await db`insert into "user" (id, name, email) values (${userId}, ${name}, ${email})`;
      await db`insert into workspace_members (workspace_id, user_id, role) values (${workspace.id}, ${userId}, ${role})`;
      return { userId, email };
    });
  },

  // The default page and context start signed in as the worker's account, in this test's fresh workspace.
  storageState: async ({ account, workspace }, provide) => {
    void workspace;
    await provide(account.storageState);
  },
});
