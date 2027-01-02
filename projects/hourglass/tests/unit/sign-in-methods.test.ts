// What a product offers and what an environment has settings for (CLK-468, docs/security.md, "Sign-in methods").
import { afterEach, describe, expect, it, vi } from "vitest";
import { SIGN_IN, type SignInConfig } from "@/config/sign-in";
import { redactText } from "@/lib/error-log";
import { resolveSignIn } from "@/server/sign-in-methods";

const CANARY = "canary-7f3a";
const ID = { GOOGLE_CLIENT_ID: `${CANARY}-id` };
const SECRET = { GOOGLE_CLIENT_SECRET: `${CANARY}-secret` };
const ON = { on: true };
const NOT_CHOSEN = { on: false, why: "product" };
const lacks = (...missing: string[]) => ({ on: false, why: "not-configured", missing });

const all: SignInConfig = { methods: { password: true, google: true, emailLink: true }, confirmEmail: true };
const only = (method: "google" | "emailLink"): SignInConfig => ({
  methods: method === "google" ? { password: false, google: true, emailLink: false } : { password: false, google: false, emailLink: true },
  confirmEmail: false,
});

describe("the product's choice", () => {
  it("does not compile without a method", () => {
    // @ts-expect-error a product needs at least one
    const none: SignInConfig = { methods: { password: false, google: false, emailLink: false }, confirmEmail: false };
    expect(() => resolveSignIn(none, { ...ID, ...SECRET }, "http")).toThrow("No method is on in src/config/sign-in.ts");
  });

  it("can't switch on what is not built", () => {
    // @ts-expect-error CLK-469 builds it
    const google: typeof SIGN_IN = { methods: { password: true, google: true, emailLink: false }, confirmEmail: true };
    expect(google).not.toEqual(SIGN_IN);
  });

  it("of this product: the password, without any setting", () => {
    expect(resolveSignIn(SIGN_IN, {}, "off")).toEqual({ password: ON, google: NOT_CHOSEN, emailLink: NOT_CHOSEN, confirmEmail: lacks("EMAIL_TRANSPORT") });
    expect(resolveSignIn(SIGN_IN, {}, "http").confirmEmail).toEqual(ON);
  });
});

describe("the settings of an environment", () => {
  it("all there: all on", () => {
    for (const email of ["mailbox", "http"] as const) {
      expect(resolveSignIn(all, { ...ID, ...SECRET }, email)).toEqual({ password: ON, google: ON, emailLink: ON, confirmEmail: ON });
    }
  });

  it.each([{}, { GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "  " }])("none, or empty: off, and named", (env) => {
    expect(resolveSignIn(all, env, "off")).toEqual({
      password: ON,
      google: lacks("GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"),
      emailLink: lacks("EMAIL_TRANSPORT"),
      confirmEmail: lacks("EMAIL_TRANSPORT"),
    });
  });

  it("of a method the product doesn't have change nothing, not even half of them", () => {
    for (const env of [ID, SECRET, { ...ID, ...SECRET }]) expect(resolveSignIn(SIGN_IN, env, "http").google).toEqual(NOT_CHOSEN);
  });

  it.each([
    ["half of Google's: no secret", all, ID, "http", "GOOGLE_CLIENT_SECRET"],
    ["half of Google's: no id", all, SECRET, "http", "GOOGLE_CLIENT_ID"],
    ["half of Google's: an empty id", all, { ...SECRET, GOOGLE_CLIENT_ID: " " }, "http", "GOOGLE_CLIENT_ID"],
    ["only Google, and none", only("google"), {}, "http", "GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET"],
    ["only the link, and no email", only("emailLink"), { ...ID, ...SECRET }, "off", "EMAIL_TRANSPORT"],
  ] as const)("%s: refused, with the missing names and no value", (_what, config, env, email, names) => {
    let message = "";
    try {
      resolveSignIn(config, env, email);
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toMatch(new RegExp(`[Mm]issing[^:]*: ${names}\\.$`));
    expect(message).not.toContain(CANARY);
    // The boot prints it through the log's filter, which cuts a long line and hides what looks like a token.
    const line = `hourglass: refusing to start: ${message}`;
    expect(redactText(line, [])).toBe(line);
  });
});

describe("what the pages say about a method without settings", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.doUnmock("@/config/sign-in");
    vi.resetModules();
  });

  const said = async (config: SignInConfig, appEnv: string | undefined) => {
    vi.resetModules();
    vi.doMock("@/config/sign-in", () => ({ SIGN_IN: config }));
    for (const name of ["EMAIL_TRANSPORT", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]) vi.stubEnv(name, "");
    vi.stubEnv("APP_ENV", appEnv);
    return (await import("@/server/sign-in-methods")).notSetUpHere();
  };

  it("names it outside production", async () => {
    expect(await said(all, "testing")).toEqual(["Google sign-in is not set up in this environment.", "Sign-in by email link is not set up in this environment."]);
  });

  it.each(["production", "rehearsal", "staging", undefined])("says nothing where APP_ENV is %s", async (appEnv) => {
    expect(await said(all, appEnv)).toEqual([]);
  });

  it("says nothing about what this product doesn't offer", async () => {
    expect(await said(SIGN_IN, "testing")).toEqual([]);
  });
});
