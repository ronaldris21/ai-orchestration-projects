import { describe, expect, it } from "vitest";
import { readEmailSettings } from "./settings";

const CANARY = "canary-7f3a";
const http = {
  EMAIL_TRANSPORT: "http",
  EMAIL_HTTP_URL: `https://mail.example.com/${CANARY}`,
  EMAIL_HTTP_KEY: `key-${CANARY}`,
  EMAIL_FROM: `Acme <${CANARY}@example.com>`,
};
const read = (env: Record<string, string | undefined>, mailboxAllowed = false) => readEmailSettings(env, { mailboxAllowed });
function refusal(env: Record<string, string | undefined>, mailboxAllowed = false): string {
  try {
    read(env, mailboxAllowed);
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error("the settings were accepted");
}

describe("readEmailSettings", () => {
  it.each([{}, { EMAIL_TRANSPORT: "" }, { EMAIL_TRANSPORT: "  " }, { ...http, EMAIL_TRANSPORT: undefined }])("is off without a transport", (env) => {
    expect(read(env)).toEqual({ transport: "off" });
  });

  it("reads the http settings", () => {
    expect(read(http)).toEqual({ transport: "http", url: http.EMAIL_HTTP_URL, key: http.EMAIL_HTTP_KEY, from: http.EMAIL_FROM });
  });

  it.each(["EMAIL_HTTP_URL", "EMAIL_HTTP_KEY", "EMAIL_FROM"])("names %s when it is missing or empty, and only that one", (name) => {
    for (const value of [undefined, "", " "]) {
      const message = refusal({ ...http, [name]: value });
      expect(message.match(/EMAIL_(?!TRANSPORT)\w+/g)).toEqual([name]);
      expect(message).not.toContain(CANARY);
    }
  });

  it.each(["mail@example.com", "Acme <mail@example.com>", "Acme<mail@example.com>", "<mail@example.com>", '"Acme, Inc." <no-reply+app@mail.example.co>', "Équipe Acme <bonjour@exemple.fr>", "O'Brien & Sons-Team! <a@example.com>", '"Acme (sales): [EU]; a\\b@c <d>" <a@example.com>', '"Acme \\"The\\" Co" <a@example.com>'])(
    "takes %s as the sender",
    (from) => {
      expect(read({ ...http, EMAIL_FROM: from })).toMatchObject({ from });
    },
  );

  it("names everything that is missing at once", () => {
    expect(refusal({ EMAIL_TRANSPORT: "http" })).toMatch(/EMAIL_HTTP_URL, EMAIL_HTTP_KEY, EMAIL_FROM/);
  });

  it.each([
    ["EMAIL_HTTP_URL", `http://mail.example.com/${CANARY}`],
    ["EMAIL_HTTP_URL", CANARY],
    ["EMAIL_HTTP_URL", `https://user:${CANARY}@mail.example.com/`],
    ["EMAIL_HTTP_KEY", `${CANARY}\nX-Other: 1`],
    ["EMAIL_HTTP_KEY", `${CANARY} two`],
    ["EMAIL_FROM", CANARY],
    ["EMAIL_FROM", `a@example.com\n${CANARY}`],
    // A sender the provider can't read ends every message in a final refusal, so the app must not start with one.
    ["EMAIL_FROM", `Acme <${CANARY}@example.com`],
    ["EMAIL_FROM", `Acme ${CANARY}@example.com>`],
    ["EMAIL_FROM", `Acme ${CANARY}@example.com`],
    ["EMAIL_FROM", `Acme <<${CANARY}@example.com>`],
    ["EMAIL_FROM", `Acme <${CANARY}@example.com>>`],
    ["EMAIL_FROM", `Acme <${CANARY}@example.com> x`],
    ["EMAIL_FROM", `Acme <${CANARY} x@example.com>`],
    ["EMAIL_FROM", `Acme <${CANARY}@x@example.com>`],
    ["EMAIL_FROM", `Acme <${CANARY}@>`],
    ["EMAIL_FROM", "Acme <@example.com>"],
    ["EMAIL_FROM", "Acme <>"],
    ["EMAIL_FROM", `${CANARY}@example.com, b@example.com`],
    ["EMAIL_FROM", `A <${CANARY}@example.com>, B <b@example.com>`],
    // A name with one of `( ) < > [ ] : ; @ \ , . "` is read as something else unless it is quoted.
    ["EMAIL_FROM", `Acme, Inc. <${CANARY}@example.com>`],
    ["EMAIL_FROM", `Acme Inc. <${CANARY}@example.com>`],
    ["EMAIL_FROM", `Acme (sales) <${CANARY}@example.com>`],
    ["EMAIL_FROM", `Acme: sales <${CANARY}@example.com>`],
    ["EMAIL_FROM", `Acme; sales <${CANARY}@example.com>`],
    ["EMAIL_FROM", `Acme [sales] <${CANARY}@example.com>`],
    ["EMAIL_FROM", `Acme \\ sales <${CANARY}@example.com>`],
    ["EMAIL_FROM", `"Acme <${CANARY}@example.com>`],
    ["EMAIL_FROM", `Acme" <${CANARY}@example.com>`],
    ["EMAIL_FROM", `"Acme\\" <${CANARY}@example.com>`],
    ["EMAIL_FROM", `"${CANARY}@example.com`],
    ["EMAIL_FROM", `Acme <"${CANARY}@example.com>`],
    // Characters nobody sees can turn a name around or hide a part of it.
    ["EMAIL_FROM", `Ac\u202Eme <${CANARY}@example.com>`],
    ["EMAIL_FROM", `"Ac\u200Bme" <${CANARY}@example.com>`],
    ["EMAIL_FROM", `Ac\u2028me <${CANARY}@example.com>`],
    ["EMAIL_FROM", `Acme <${CANARY}\u200D@example.com>`],
    ["EMAIL_TRANSPORT", CANARY],
    ["EMAIL_TRANSPORT", "HTTP"],
  ])("refuses a wrong %s without showing it", (name, value) => {
    const message = refusal({ ...http, [name]: value }, true);
    expect(message).toContain(name);
    expect(message).not.toContain(value);
    expect(message).not.toContain(CANARY);
  });

  it("gives the mailbox only where the caller allows it", () => {
    expect(read({ EMAIL_TRANSPORT: "mailbox" }, true)).toEqual({ transport: "mailbox" });
    expect(refusal({ EMAIL_TRANSPORT: "mailbox" })).toMatch(/EMAIL_TRANSPORT/);
  });

  it("refuses every transport in the deploy rehearsal, which runs on a copy of real data", () => {
    expect(refusal({ ...http, APP_ENV: "rehearsal" })).toMatch(/EMAIL_TRANSPORT.*rehearsal/);
    expect(refusal({ EMAIL_TRANSPORT: "mailbox", APP_ENV: "rehearsal" }, true)).toMatch(/EMAIL_TRANSPORT.*rehearsal/);
    expect(refusal({ ...http, APP_ENV: " rehearsal" })).toMatch(/rehearsal/);
    expect(read({ APP_ENV: "rehearsal" })).toEqual({ transport: "off" });
  });
});
