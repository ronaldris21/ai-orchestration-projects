import { createHmac, hkdfSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { emailKeys } from "./seal";

const secret = "a-test-secret-of-some-length-0001";
const keys = emailKeys(secret);
const id = "5b0c5a52-6b0e-4c7e-9d55-0d6b0a4f7b11";
const email = { to: "ana@example.com", subject: "Choose a new word", text: "Open https://app.example.com/t/abc — ñ", html: "<p>Hi</p>" };

describe("seal and open", () => {
  it("gives back the same message", () => {
    expect(keys.open(id, keys.seal(id, email))).toEqual(email);
    expect(emailKeys(secret).open(id, keys.seal(id, email))).toEqual(email);
  });

  it("shows nothing of the message, and never seals the same way twice", () => {
    const sealed = keys.seal(id, email);
    const raw = sealed + Buffer.from(sealed.split(".")[1] ?? "", "base64url").toString("latin1");
    for (const part of ["ana@example", "example.com", "Choose", "/t/abc"]) expect(raw).not.toContain(part);
    expect(keys.seal(id, email)).not.toBe(sealed);
  });

  it("can't be opened on another row, with another secret, or after a change", () => {
    const sealed = keys.seal(id, email);
    const middle = Math.floor(sealed.length / 2);
    const changed = sealed.slice(0, middle) + (sealed[middle] === "A" ? "B" : "A") + sealed.slice(middle + 1);
    expect(() => keys.open("5b0c5a52-6b0e-4c7e-9d55-0d6b0a4f7b12", sealed)).toThrow();
    expect(() => emailKeys("another-test-secret-of-some-length").open(id, sealed)).toThrow();
    for (const broken of [changed, sealed.slice(0, 20), "", "v1.", `v2${sealed.slice(2)}`, `${sealed}.x`, `${sealed}=`, `${sealed} `]) expect(() => keys.open(id, broken)).toThrow();
  });

  // Messages wait in the database while a new version starts. One that no longer opens them gives up on all of them.
  it("opens what an earlier version sealed", () => {
    const sealed = "v1.BwcHBwcHBwcHBwcHlvte2CgQdGipRdVVHAJvAMF7XtDZo6-VNB_p41idrb3aGOqLXgqAVem0zoZVfEsgnOXEdQPiiQ7tA2mAaYZZyS-62HMSXUbeX28Nso8pZlOAHSiAaQQ";
    expect(keys.open(id, sealed)).toEqual({ to: "ana@example.com", subject: "Hi", text: "Hi", html: "<p>Hi</p>" });
  });

  it("refuses to work without a secret", () => {
    expect(() => emailKeys("")).toThrow();
  });
});

describe("recipientKey", () => {
  it("is 43 characters, the same for any case, and different per address and per secret", () => {
    const key = keys.recipientKey("ana@example.com");
    expect(key).toMatch(/^[\w-]{43}$/);
    expect(keys.recipientKey(" Ana@Example.COM ")).toBe(key);
    expect(keys.recipientKey("bea@example.com")).not.toBe(key);
    expect(emailKeys("another-test-secret-of-some-length").recipientKey("ana@example.com")).not.toBe(key);
  });

  it("has a key of its own, not the one that encrypts", () => {
    const under = (label: string) => createHmac("sha256", Buffer.from(hkdfSync("sha256", secret, "", label, 32))).update("ana@example.com").digest("base64url");
    expect(keys.recipientKey("ana@example.com")).toBe(under("email/recipient/v1"));
    expect(keys.recipientKey("ana@example.com")).not.toBe(under("email/seal/v1"));
  });
});
