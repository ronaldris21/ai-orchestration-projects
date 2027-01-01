import { describe, expect, it } from "vitest";
import { loopbackDatabaseUrl, maskSecrets, migrationBlockedReason, registerSecret } from "./env";

describe("maskSecrets", () => {
  it("hides the password in postgres URLs", () => {
    const out = maskSecrets("DATABASE_URL=postgres://hourglass:s3cr3t-pw@localhost:54322/db ok", []);
    expect(out).toBe("DATABASE_URL=postgres://hourglass:***@localhost:54322/db ok");
    expect(out).not.toContain("s3cr3t-pw");
  });

  it("hides postgresql:// URLs and several per line", () => {
    const out = maskSecrets("a postgresql://u:p1@h/d b postgres://v:p2@h/e", []);
    expect(out).toBe("a postgresql://u:***@h/d b postgres://v:***@h/e");
  });

  it("hides known secret values wherever they appear", () => {
    expect(maskSecrets("token=abcdef123456 end", ["abcdef123456"])).toBe("token=*** end");
  });

  it("hides a secret made at run time once it is registered", () => {
    const made = "0f".repeat(32);
    expect(maskSecrets(`role password ${made}`)).toContain(made);
    registerSecret(made);
    expect(maskSecrets(`role password ${made}, url postgres://r:${made}@h/d`)).toBe("role password ***, url postgres://r:***@h/d");
  });
});

describe("migrationBlockedReason", () => {
  it("allows development and testing", () => {
    expect(migrationBlockedReason("development", {})).toBeNull();
    expect(migrationBlockedReason("testing", {})).toBeNull();
  });

  it("blocks production unless the deploy pipeline set HOURGLASS_DEPLOY=1", () => {
    expect(migrationBlockedReason("production", {})).toMatch(/deploy pipeline/);
    expect(migrationBlockedReason("production", { HOURGLASS_DEPLOY: "1" })).toBeNull();
  });
});

describe("loopbackDatabaseUrl", () => {
  it.each([
    ["with credentials", "postgres://hourglass:pw@localhost:54322/db", "postgres://hourglass:pw@127.0.0.1:54322/db"],
    ["postgresql scheme, upper-case host", "postgresql://u:p@LOCALHOST:5432/d?sslmode=disable", "postgresql://u:p@127.0.0.1:5432/d?sslmode=disable"],
    ["no credentials, no port", "postgres://localhost/db", "postgres://127.0.0.1/db"],
    ["a percent-encoded password is kept byte for byte", "postgres://u:p%40ss%2Flocalhost@localhost:1/d", "postgres://u:p%40ss%2Flocalhost@127.0.0.1:1/d"],
  ])("dials the IPv4 loopback address instead of localhost: %s", (_name, input, expected) => {
    expect(loopbackDatabaseUrl(input)).toBe(expected);
  });

  it.each([
    ["an IP literal", "postgres://u:p@127.0.0.1:54322/db"],
    ["IPv6 loopback", "postgres://u:p@[::1]:54322/db"],
    ["a compose service name", "postgres://u:p@db-test:5432/db"],
    ["a host that only starts with localhost", "postgres://u:p@localhost.example:5432/db"],
    ["localhost only in the path", "postgres://u:p@db-test:5432/localhost"],
    ["localhost only in a query parameter", "postgres://u:p@db-test:5432/db?application_name=localhost"],
    ["not a postgres URL", "http://localhost:3000"],
  ])("leaves %s alone", (_name, input) => {
    expect(loopbackDatabaseUrl(input)).toBe(input);
  });
});
