import { describe, expect, it } from "vitest";
import { APP_GRANTS, APP_ROLE, AppRoleError, RUN_ROLE_NAME, appGrantStatements, createRunRole } from "./app-role";

describe("appGrantStatements", () => {
  it("writes the real map: every table in full, then the narrower ones, then what future tables get", () => {
    expect(appGrantStatements(APP_ROLE, "owner", "hourglass")).toEqual([
      'GRANT CONNECT ON DATABASE "hourglass" TO "hourglass_app"',
      'GRANT USAGE ON SCHEMA public TO "hourglass_app"',
      'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "hourglass_app"',
      'REVOKE UPDATE ON "time_entry_tombstones" FROM "hourglass_app"',
      'REVOKE UPDATE, DELETE ON "workspace_currency_changes" FROM "hourglass_app"',
      'REVOKE UPDATE ON "billing_open_checkouts" FROM "hourglass_app"',
      'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "hourglass_app"',
      'ALTER DEFAULT PRIVILEGES FOR ROLE "owner" IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO "hourglass_app"',
      'ALTER DEFAULT PRIVILEGES FOR ROLE "owner" IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO "hourglass_app"',
    ]);
  });

  it.each([
    ["role", () => appGrantStatements('x"; drop table tags; --', "owner", "db")],
    ["owner", () => appGrantStatements("r", 'o"wner', "db")],
    ["database", () => appGrantStatements("r", "owner", "db-1")],
    ["table", () => appGrantStatements("r", "owner", "db", { default: APP_GRANTS.default, narrowed: { "two words": ["SELECT"] } })],
  ])("refuses a %s name that would need escaping", (_what, build) => {
    expect(build).toThrow(/refusing .* as a database identifier/);
  });
});

describe("run roles", () => {
  it.each(["ci_1733500000000_abc123_app", "preview_1733500000000_abc123_app", "rehearsal_0123456789ab_1733500000000_abc123_app"])("%s is one", (name) => expect(RUN_ROLE_NAME.test(name)).toBe(true));
  it.each([APP_ROLE, "ci_1733500000000_abc123", "ci_173350000000_abc123_app", "rehearsal_1733500000000_abc123_app", "xci_1733500000000_abc123_app", "hourglass_app_0123456789ab_abc123"])("%s is not", (name) =>
    expect(RUN_ROLE_NAME.test(name)).toBe(false),
  );
  it("are refused, before any connection, for a database that is not a throwaway", async () => {
    await expect(createRunRole("postgres://u:p@127.0.0.1:1/hourglass_test", "hourglass_test")).rejects.toThrow(/only ci_\* and preview_\*/);
  });
});

it("AppRoleError lists every problem", () => {
  expect(new AppRoleError(["a", "b"]).message).toBe("the app role does not match its grant map: a; b");
});
