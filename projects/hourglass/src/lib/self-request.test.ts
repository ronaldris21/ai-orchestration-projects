import { describe, expect, it } from "vitest";
import { isSelfRequest, markForSelf, SELF_HEADER, selfKey } from "./self-request";

const OWN = "a".repeat(64);
const PORT = "3000";
const req = (over: Partial<{ host: string | null; method: string; key: string | null }> = {}) => ({ host: "localhost:3000", method: "GET", key: OWN, ...over });

describe("isSelfRequest", () => {
  it.each(["localhost:3000", "127.0.0.1:3000", "[::1]:3000"])("knows its own request on %s", (host) => {
    for (const method of ["GET", "HEAD", "POST"]) expect(isSelfRequest(req({ host, method }), PORT, OWN)).toBe(true);
  });

  it.each([
    ["no key", null],
    ["an empty key", ""],
    ["another key of the same length", "b".repeat(64)],
    ["the start of the key", OWN.slice(0, 63)],
    ["the key and more", `${OWN}a`],
    ["the key twice, as Node joins a repeated header", `${OWN}, ${OWN}`],
    ["as many characters in more bytes", "é".repeat(64)],
  ])("does not take %s for it", (_name, key) => {
    for (const method of ["GET", "HEAD", "POST"]) expect(isSelfRequest(req({ key, method }), PORT, OWN)).toBe(false);
  });

  it.each([
    ["the published port", "localhost:3100"],
    ["no port", "localhost"],
    ["the configured name", "hourglass.localhost:3200"],
    ["the configured name on the inner port", "hourglass.localhost:3000"],
    ["a foreign host", "rebind.example:3000"],
    ["a name that only starts like it", "localhost:3000.rebind.example"],
    ["no host", null],
  ])("does not take the right key under %s", (_name, host) => {
    expect(isSelfRequest(req({ host }), PORT, OWN)).toBe(false);
  });

  it.each(["PUT", "DELETE", "PATCH", "OPTIONS"])("does not take the right key on a %s", (method) => {
    expect(isSelfRequest(req({ method }), PORT, OWN)).toBe(false);
  });

  it.each([undefined, ""])("knows nothing without a port (%j)", (port) => {
    expect(isSelfRequest(req({ host: "localhost:" }), port, OWN)).toBe(false);
    expect(isSelfRequest(req({ host: "localhost:undefined" }), port, OWN)).toBe(false);
  });

  it("uses a random key of 32 bytes unless told another", () => {
    expect(selfKey).toMatch(/^[0-9a-f]{64}$/);
    expect(isSelfRequest(req({ key: selfKey }), PORT)).toBe(true);
    expect(isSelfRequest(req(), PORT)).toBe(false);
  });
});

describe("markForSelf", () => {
  it("replaces what the caller sent on a POST", () => {
    const headers = new Headers({ [SELF_HEADER]: "theirs", accept: "*/*" });
    markForSelf(headers, "POST", OWN);
    expect([...headers]).toEqual([["accept", "*/*"], [SELF_HEADER, OWN]]);
  });

  it.each(["GET", "HEAD", "PUT"])("only drops it on a %s", (method) => {
    const headers = new Headers({ [SELF_HEADER]: "theirs", accept: "*/*" });
    markForSelf(headers, method, OWN);
    expect([...headers]).toEqual([["accept", "*/*"]]);
  });
});
