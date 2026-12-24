import { describe, expect, it } from "vitest";
import { field, isTimeZone, nameField, safeNext, trustedClientIp } from "./request";

describe("safeNext: open-redirect attempts fall back to /tracker", () => {
  it.each([
    "//evil.example",
    "/\\evil.example",
    "/\t/evil.example",
    "/\n/evil.example",
    "/\r/evil.example",
    "/%09/evil.example",
    "/%0a/evil.example",
    "/%2F%2Fevil.example",
    "/%2f/evil.example",
    "/%5Cevil.example",
    "%2F%2Fevil.example",
    "https://evil.example",
    "javascript:alert(1)",
    " /team",
    "/.//evil.example",
    "/..//evil.example",
    "/./%2F/evil.example",
    "/a/..//evil.example",
    "/a/b/../..//evil.example",
    "/./\\evil.example",
  ])("%j", (next) => {
    expect(safeNext(next)).toBe("/tracker");
  });

  it("keeps ordinary same-site paths with their query and hash", () => {
    expect(safeNext("/team?tab=members#invites")).toBe("/team?tab=members#invites");
    expect(safeNext("/projects?q=web%20design")).toBe("/projects?q=web%20design");
    // Dot segments are fine as long as the result stays a plain path; the resolved form is returned.
    expect(safeNext("/a/../team")).toBe("/team");
    expect(safeNext("/./projects")).toBe("/projects");
  });
});

describe("trustedClientIp", () => {
  it("ignores X-Forwarded-For unless a trusted proxy is configured", () => {
    expect(trustedClientIp("203.0.113.7", undefined)).toBeNull();
    expect(trustedClientIp("203.0.113.7", "0")).toBeNull();
    expect(trustedClientIp("203.0.113.7", "nope")).toBeNull();
  });

  it("takes the address the outermost trusted proxy saw (hop-th from the right)", () => {
    expect(trustedClientIp("6.6.6.6, 203.0.113.7", "1")).toBe("203.0.113.7");
    expect(trustedClientIp("6.6.6.6, 203.0.113.7, 10.0.0.2", "2")).toBe("203.0.113.7");
    expect(trustedClientIp("203.0.113.7", "2")).toBeNull();
  });
});

describe("safeNext", () => {
  it("keeps same-site paths and rejects other origins", () => {
    expect(safeNext("/team")).toBe("/team");
    expect(safeNext("/invite/abc")).toBe("/invite/abc");
    expect(safeNext("//evil.example")).toBe("/tracker");
    expect(safeNext("/\\evil.example")).toBe("/tracker");
    expect(safeNext("https://evil.example")).toBe("/tracker");
    expect(safeNext(null)).toBe("/tracker");
  });
});

describe("isTimeZone", () => {
  it("accepts IANA zones only", () => {
    expect(isTimeZone("UTC")).toBe(true);
    expect(isTimeZone("America/Chicago")).toBe(true);
    expect(isTimeZone("Mars/Olympus")).toBe(false);
    expect(isTimeZone("")).toBe(false);
  });
});

describe("field", () => {
  const form = (value: string | Blob) => {
    const data = new FormData();
    data.set("name", value);
    data.set("password", value);
    return data;
  };

  it("passes a clean value through and reads an absent one as empty", () => {
    expect(field(form("Ada"), "name")).toBe("Ada");
    expect(field(new FormData(), "name")).toBe("");
    expect(field("not a form" as unknown as FormData, "name")).toBe("");
  });

  it("never passes on a control character, an oversized value or a file", () => {
    for (const value of ["a\u0000b", "x".repeat(4097), new Blob(["x"])]) expect(field(form(value), "name")).toBe(" ");
  });

  it("keeps any character in a secret, and reads an oversized secret as empty", () => {
    expect(field(form("pa\tss\u0001word"), "password")).toBe("pa\tss\u0001word");
    expect(field(form("x".repeat(4097)), "password")).toBe("");
  });
});

describe("nameField", () => {
  const read = (value?: string | Blob) => {
    const data = new FormData();
    if (value !== undefined) data.set("name", value);
    return nameField(data, "name", "Enter a name.");
  };

  it("collapses whitespace, a pasted tab too, and applies the 80 character limit to what is left", () => {
    expect(read(" Ada \t\r\n Lovelace ")).toEqual({ ok: true, value: "Ada Lovelace" });
    expect(read(`\t${"a".repeat(80)}\t`)).toEqual({ ok: true, value: "a".repeat(80) });
  });

  it("answers the caller's message for a blank, too long or non-text name", () => {
    for (const value of [undefined, " \t ", "a".repeat(81), " ".repeat(5000), new Blob(["x"])]) {
      expect(read(value)).toEqual({ ok: false, reason: "length", error: "Enter a name." });
    }
  });

  it("tells another control character apart", () => {
    for (const value of ["a\u0000b", "a\u0085b", "\u0007"]) {
      expect(read(value)).toEqual({ ok: false, reason: "control", error: "Remove the control characters and try again." });
    }
  });
});
