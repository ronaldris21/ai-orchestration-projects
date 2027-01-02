import { describe, expect, it } from "vitest";
import { passwordChangedEmail, resetPasswordEmail } from "./account-emails";

const ORIGIN = "https://app.example.com";

describe("the messages about an account", () => {
  it("the reset has its link, says how long it works, and that doing nothing is fine", () => {
    const url = `${ORIGIN}/reset-password?token=abc`;
    const { action, paragraphs, footer } = resetPasswordEmail(url);
    expect(action?.url).toBe(url);
    expect(paragraphs.join(" ")).toMatch(/once.*30 minutes/);
    expect(footer).toMatch(/did not ask.*ignore/i);
  });

  it("the notice of a change has no link, and says what to do when it was somebody else", () => {
    const { action, paragraphs, footer } = passwordChangedEmail();
    expect(action).toBeUndefined();
    expect(paragraphs.join(" ")).toMatch(/changed.*logged out/);
    expect(footer).toMatch(/not you/i);
  });

  it("neither names the product: the layout adds the name", () => {
    expect(JSON.stringify([resetPasswordEmail(ORIGIN), passwordChangedEmail()])).not.toMatch(/hourglass|clockify|time/i);
  });
});
