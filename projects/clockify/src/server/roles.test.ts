import { describe, expect, it } from "vitest";
import { canManageTeam, isAssignableRole, memberChangeDenied } from "./roles";

describe("canManageTeam", () => {
  it("allows owners and admins, not members", () => {
    expect(canManageTeam("owner")).toBe(true);
    expect(canManageTeam("admin")).toBe(true);
    expect(canManageTeam("member")).toBe(false);
  });
});

describe("isAssignableRole", () => {
  it("accepts admin and member only", () => {
    expect(isAssignableRole("admin")).toBe(true);
    expect(isAssignableRole("member")).toBe(true);
    expect(isAssignableRole("owner")).toBe(false);
    expect(isAssignableRole("root")).toBe(false);
    expect(isAssignableRole(undefined)).toBe(false);
  });
});

describe("memberChangeDenied", () => {
  const base = { actorId: "a", targetId: "t" } as const;

  it("lets owners and admins change a member's role or remove them", () => {
    expect(memberChangeDenied({ ...base, kind: "role", actorRole: "owner", targetRole: "member", newRole: "admin" })).toBeNull();
    expect(memberChangeDenied({ ...base, kind: "role", actorRole: "admin", targetRole: "admin", newRole: "member" })).toBeNull();
    expect(memberChangeDenied({ ...base, kind: "remove", actorRole: "admin", targetRole: "member" })).toBeNull();
  });

  it("denies members every team action", () => {
    expect(memberChangeDenied({ ...base, kind: "role", actorRole: "member", targetRole: "member", newRole: "admin" })).toMatch(/owners and admins/);
    expect(memberChangeDenied({ ...base, kind: "remove", actorRole: "member", targetRole: "member" })).toMatch(/owners and admins/);
  });

  it("never touches the owner and never grants ownership", () => {
    expect(memberChangeDenied({ ...base, kind: "remove", actorRole: "admin", targetRole: "owner" })).toMatch(/owner/);
    expect(memberChangeDenied({ ...base, kind: "role", actorRole: "admin", targetRole: "owner", newRole: "member" })).toMatch(/owner/);
    expect(memberChangeDenied({ ...base, kind: "role", actorRole: "owner", targetRole: "member", newRole: "owner" })).toMatch(/can't be assigned/);
  });

  it("stops managers acting on themselves", () => {
    expect(memberChangeDenied({ kind: "remove", actorId: "a", targetId: "a", actorRole: "admin", targetRole: "admin" })).toMatch(/your own/);
  });
});
