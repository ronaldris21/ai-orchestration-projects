import { afterEach, describe, expect, it, vi } from "vitest";
import { seedBlockedReason } from "./guard";

const DEV_URL = "postgres://app:secret@localhost:54321/hourglass";
afterEach(() => vi.unstubAllEnvs());

describe("seedBlockedReason", () => {
  it("allows development on the development database", () => {
    expect(seedBlockedReason({ appEnv: "development", databaseUrl: DEV_URL })).toBeNull();
    expect(seedBlockedReason({ appEnv: "development", databaseUrl: "postgres://app:x@127.0.0.1:54321/hourglass" })).toBeNull();
    expect(seedBlockedReason({ appEnv: "development", databaseUrl: "postgres://app:x@[::1]:54321/hourglass" })).toBeNull();
  });

  it.each(["production", "testing", "e2e", ""])("refuses APP_ENV=%s", (appEnv) => {
    expect(seedBlockedReason({ appEnv, databaseUrl: DEV_URL })).toMatch(/APP_ENV=development/);
  });

  it.each([
    ["testing", 54322],
    ["production", 54323],
  ])("refuses the %s database port %i, even with APP_ENV=development", (_, port) => {
    expect(seedBlockedReason({ appEnv: "development", databaseUrl: `postgres://app:x@localhost:${port}/hourglass` })).toMatch(
      new RegExp(`port ${port}`),
    );
  });

  it.each([
    ["?port=54323", `${DEV_URL}?port=54323`],
    ["?host=prod.example.com", `${DEV_URL}?host=prod.example.com`],
  ])("refuses a development URL with %s (the client honours the query over the URL)", (_, url) => {
    expect(seedBlockedReason({ appEnv: "development", databaseUrl: url })).toMatch(/query/);
  });

  it("refuses while PGPORT, PGHOST or PGSERVICE is set", () => {
    for (const name of ["PGPORT", "PGHOST", "PGSERVICE"]) {
      vi.stubEnv(name, "x");
      expect(seedBlockedReason({ appEnv: "development", databaseUrl: DEV_URL }), name).toMatch(new RegExp(name));
      vi.unstubAllEnvs();
    }
  });

  it("refuses a database that is not on this machine", () => {
    expect(seedBlockedReason({ appEnv: "development", databaseUrl: "postgres://app:x@db.example.com:54321/hourglass" })).toMatch(/local/);
  });

  it("refuses a missing or unreadable URL", () => {
    expect(seedBlockedReason({ appEnv: "development", databaseUrl: undefined })).toMatch(/DATABASE_URL/);
    expect(seedBlockedReason({ appEnv: "development", databaseUrl: "not a url" })).toMatch(/DATABASE_URL/);
  });

  it("never puts the URL or its password in the reason", () => {
    const reason = seedBlockedReason({ appEnv: "development", databaseUrl: "postgres://app:hunter2pass@localhost:54323/hourglass" });
    expect(reason).not.toContain("hunter2pass");
    expect(reason).not.toContain("postgres://");
  });
});
