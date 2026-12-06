import { describe, expect, it } from "vitest";
import { canManageCatalog, isUuid, pgErrorCode } from "./catalog-common";

describe("canManageCatalog", () => {
  it("lets owners and admins write, not members", () => {
    expect(canManageCatalog("owner")).toBe(true);
    expect(canManageCatalog("admin")).toBe(true);
    expect(canManageCatalog("member")).toBe(false);
  });
});

describe("isUuid", () => {
  it("accepts uuids and rejects anything else", () => {
    expect(isUuid("3f2b8c1e-5d4a-4b6c-9e8f-0a1b2c3d4e5f")).toBe(true);
    expect(isUuid("1 or 1=1")).toBe(false);
    expect(isUuid(7)).toBe(false);
  });
});

describe("pgErrorCode", () => {
  it("finds the SQLSTATE on the error or through Drizzle's cause wrapper", () => {
    expect(pgErrorCode({ code: "23505" })).toBe("23505");
    expect(pgErrorCode(Object.assign(new Error("Failed query"), { cause: { code: "23503" } }))).toBe("23503");
  });

  it("ignores non-SQLSTATE codes such as Node's ECONNREFUSED", () => {
    expect(pgErrorCode({ code: "ECONNREFUSED" })).toBeUndefined();
    expect(pgErrorCode(null)).toBeUndefined();
  });
});
