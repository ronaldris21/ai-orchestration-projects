import { describe, expect, it } from "vitest";
import type { WorkspaceRole } from "@/db/schema";
import { canManageTeam, isAssignableRole, mayInvite, memberActionsFor, memberChangeDenied } from "./roles";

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

describe("mayInvite", () => {
  it("lets an owner or admin invite with an assignable role", () => {
    for (const sender of ["owner", "admin"] as const) {
      expect(mayInvite(sender, "admin")).toBe(true);
      expect(mayInvite(sender, "member")).toBe(true);
      expect(mayInvite(sender, "owner")).toBe(false);
    }
  });

  it("lets nobody else invite: a member, someone who left, an unknown sender", () => {
    for (const sender of ["member", null, undefined] as const) expect(mayInvite(sender, "member")).toBe(false);
  });
});

describe("memberChangeDenied", () => {
  const base = { actorId: "a", targetId: "t" } as const;

  it("lets the owner change or remove admins and members", () => {
    expect(memberChangeDenied({ ...base, kind: "role", actorRole: "owner", targetRole: "admin", newRole: "member" })).toBeNull();
    expect(memberChangeDenied({ ...base, kind: "role", actorRole: "owner", targetRole: "member", newRole: "admin" })).toBeNull();
    expect(memberChangeDenied({ ...base, kind: "remove", actorRole: "owner", targetRole: "admin" })).toBeNull();
  });

  it("lets admins change or remove members", () => {
    expect(memberChangeDenied({ ...base, kind: "role", actorRole: "admin", targetRole: "member", newRole: "admin" })).toBeNull();
    expect(memberChangeDenied({ ...base, kind: "remove", actorRole: "admin", targetRole: "member" })).toBeNull();
  });

  it("denies admins any change to a peer admin", () => {
    expect(memberChangeDenied({ ...base, kind: "role", actorRole: "admin", targetRole: "admin", newRole: "member" })).toBe("admin_peer");
    expect(memberChangeDenied({ ...base, kind: "remove", actorRole: "admin", targetRole: "admin" })).toBe("admin_peer");
  });

  it("denies members every team action", () => {
    expect(memberChangeDenied({ ...base, kind: "role", actorRole: "member", targetRole: "member", newRole: "admin" })).toBe("forbidden");
    expect(memberChangeDenied({ ...base, kind: "remove", actorRole: "member", targetRole: "member" })).toBe("forbidden");
    expect(memberChangeDenied({ kind: "remove", actorId: "a", targetId: "a", actorRole: "member", targetRole: "member" })).toBe("forbidden");
  });

  it("never touches the owner, the owner included, and never grants ownership", () => {
    expect(memberChangeDenied({ ...base, kind: "remove", actorRole: "admin", targetRole: "owner" })).toBe("owner_protected");
    expect(memberChangeDenied({ ...base, kind: "role", actorRole: "admin", targetRole: "owner", newRole: "member" })).toBe("owner_protected");
    expect(memberChangeDenied({ kind: "remove", actorId: "a", targetId: "a", actorRole: "owner", targetRole: "owner" })).toBe("owner_protected");
    expect(memberChangeDenied({ ...base, kind: "role", actorRole: "owner", targetRole: "member", newRole: "owner" })).toBe("invalid_role");
    expect(memberChangeDenied({ ...base, kind: "role", actorRole: "owner", targetRole: "member", newRole: "root" })).toBe("invalid_role");
  });

  it("lets an admin step down or leave, and keeps the owner out of both", () => {
    const self = { actorId: "a", targetId: "a", actorRole: "admin", targetRole: "admin" } as const;
    expect(memberChangeDenied({ ...self, kind: "role", newRole: "member" })).toBeNull();
    expect(memberChangeDenied({ ...self, kind: "remove" })).toBeNull();
  });
});

describe("memberActionsFor", () => {
  const actor = (role: WorkspaceRole) => ({ id: "me", role });
  const target = (role: WorkspaceRole, userId = "them") => ({ userId, role });
  const none = { changeRole: false, remove: false, self: false };

  it("gives the owner both controls on admins and members, none on their own row", () => {
    expect(memberActionsFor(actor("owner"), target("admin"))).toEqual({ changeRole: true, remove: true, self: false });
    expect(memberActionsFor(actor("owner"), target("member"))).toEqual({ changeRole: true, remove: true, self: false });
    expect(memberActionsFor(actor("owner"), target("owner", "me"))).toEqual(none);
  });

  it("gives an admin controls on members and on themselves, and none on peers or the owner", () => {
    expect(memberActionsFor(actor("admin"), target("member"))).toEqual({ changeRole: true, remove: true, self: false });
    expect(memberActionsFor(actor("admin"), target("admin"))).toEqual(none);
    expect(memberActionsFor(actor("admin"), target("owner"))).toEqual(none);
    expect(memberActionsFor(actor("admin"), target("admin", "me"))).toEqual({ changeRole: true, remove: true, self: true });
  });

  it("gives a member nothing", () => {
    expect(memberActionsFor(actor("member"), target("member"))).toEqual(none);
    expect(memberActionsFor(actor("member"), target("admin"))).toEqual(none);
    expect(memberActionsFor(actor("member"), target("member", "me"))).toEqual(none);
  });
});
