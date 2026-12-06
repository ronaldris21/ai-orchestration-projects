import { describe, expect, it } from "vitest";
import { maskSecrets, migrationBlockedReason } from "./env";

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
