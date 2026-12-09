import { describe, expect, it } from "vitest";
import { escapeLike, isDuplicateName, NAME_MAX_LENGTH, nameKey, normalizeName } from "./names";

describe("normalizeName", () => {
  it("trims and collapses inner whitespace", () => {
    expect(normalizeName("  Acme   Corp \t")).toEqual({ ok: true, name: "Acme Corp" });
  });

  it("rejects empty, whitespace-only and non-string input", () => {
    expect(normalizeName("")).toEqual({ ok: false, message: "Name is required" });
    expect(normalizeName("   ")).toMatchObject({ ok: false });
    expect(normalizeName(undefined, "Client name")).toEqual({ ok: false, message: "Client name is required" });
  });

  it("accepts exactly the maximum length and rejects one more", () => {
    expect(normalizeName("a".repeat(NAME_MAX_LENGTH))).toMatchObject({ ok: true });
    expect(normalizeName("a".repeat(NAME_MAX_LENGTH + 1))).toMatchObject({ ok: false });
  });

  it("normalizes unicode so composed and decomposed forms compare equal", () => {
    const composed = normalizeName("Café");
    const decomposed = normalizeName("Café");
    expect(composed).toEqual(decomposed);
  });
});

describe("normalizeName bidi controls", () => {
  it("strips override and isolate controls and keeps marks and RTL text", () => {
    expect(normalizeName("Acme \u202Eevil\u202C")).toEqual({ ok: true, name: "Acme evil" });
    expect(normalizeName("\u2066Acme\u2069")).toEqual({ ok: true, name: "Acme" });
    expect(normalizeName("שלום\u200F Acme")).toEqual({ ok: true, name: "שלום\u200F Acme" });
  });

  it("treats a name made only of controls as empty", () => {
    expect(normalizeName("\u202E\u202C", "Client name")).toEqual({ ok: false, message: "Client name is required" });
  });
});

describe("case-insensitive uniqueness", () => {
  it("treats names differing only by case as duplicates", () => {
    expect(nameKey("ACME")).toBe(nameKey("acme"));
    expect(isDuplicateName("acme corp", ["Other", "Acme Corp"])).toBe(true);
  });

  it("does not flag distinct names", () => {
    expect(isDuplicateName("Acme", ["Acme Corp", "Acm"])).toBe(false);
  });
});

describe("escapeLike", () => {
  it("escapes LIKE wildcards and the escape character", () => {
    expect(escapeLike("50%_off\\")).toBe("50\\%\\_off\\\\");
  });
});
