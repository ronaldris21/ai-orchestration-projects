import { describe, expect, it } from "vitest";
import { canManageTags, normalizeTagName, parseTagStatus, TAG_NAME_MAX } from "./tags";

describe("normalizeTagName", () => {
  it("strips bidi override controls and keeps RTL text", () => {
    expect(normalizeTagName("bug\u202Efix")).toEqual({ ok: true, name: "bugfix" });
    expect(normalizeTagName("\u202E")).toMatchObject({ ok: false });
    expect(normalizeTagName("مرحبا")).toEqual({ ok: true, name: "مرحبا" });
  });

  it("trims and collapses inner whitespace", () => {
    expect(normalizeTagName("  bug   fix \n")).toEqual({ ok: true, name: "bug fix" });
  });

  it("rejects empty, whitespace-only and non-string names", () => {
    for (const raw of ["", "   ", "\t\n", undefined, null, 42, {}]) {
      expect(normalizeTagName(raw)).toEqual({ ok: false, message: "Tag name is required" });
    }
  });

  it("accepts exactly 100 characters after trimming and rejects 101", () => {
    expect(normalizeTagName(` ${"a".repeat(TAG_NAME_MAX)} `)).toEqual({ ok: true, name: "a".repeat(100) });
    expect(normalizeTagName("a".repeat(TAG_NAME_MAX + 1))).toEqual({ ok: false, message: "Tag name must be 100 characters or fewer" });
  });

  it("keeps case (uniqueness ignores case, display does not)", () => {
    expect(normalizeTagName("Meeting")).toEqual({ ok: true, name: "Meeting" });
  });

  it("normalizes to NFC so visually equal names compare equal", () => {
    const decomposed = "café";
    expect(normalizeTagName(decomposed)).toEqual({ ok: true, name: "café" });
  });
});

describe("parseTagStatus", () => {
  it("defaults anything unknown to active", () => {
    expect(parseTagStatus("archived")).toBe("archived");
    expect(parseTagStatus("all")).toBe("all");
    expect(parseTagStatus("active")).toBe("active");
    expect(parseTagStatus(undefined)).toBe("active");
    expect(parseTagStatus(["archived"])).toBe("active");
    expect(parseTagStatus("ARCHIVED")).toBe("active");
  });
});

describe("canManageTags", () => {
  it("lets owners and admins change tags, not members", () => {
    expect(canManageTags("owner")).toBe(true);
    expect(canManageTags("admin")).toBe(true);
    expect(canManageTags("member")).toBe(false);
  });
});
