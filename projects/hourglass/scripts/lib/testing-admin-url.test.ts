// The address that throwaway databases are made and dropped through (CLK-474). It comes from TEST_ADMIN_DATABASE_URL or
// from .env.testing, and either way it is judged before the first connection. Nothing here connects or reads a settings
// file: both are replaced, so even a broken guard reaches no server, and a connection that is tried fails the test.
import { Socket } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACCEPTED_BY_BOTH, ACCEPTED_BY_TESTING_ONLY, REFUSED_URLS, type RefusedUrl } from "../../tests/unit/helpers/db-target-urls";

const settings = vi.hoisted(() => ({ file: undefined as string | undefined }));
vi.mock("./env", async (original) => ({
  ...(await original<typeof import("./env")>()),
  readEnvFile: () => {
    if (settings.file === undefined) throw new Error("missing .env.testing");
    return { DATABASE_URL: settings.file };
  },
}));
vi.mock("./proc", async (original) => ({ ...(await original<typeof import("./proc")>()), readIdent: () => "unknown" })); // no `ps` per case
const { createThrowawayDb, sweepOrphanDbs, testingAdminUrl } = await import("./db");

const VARIABLE = "TEST_ADMIN_DATABASE_URL";
const GOOD = ACCEPTED_BY_TESTING_ONLY[0]!;
const at = (path: string) => GOOD.replace(/\/[^/]*$/, `/${path}`);

const REFUSED: RefusedUrl[] = [
  ...REFUSED_URLS,
  ...ACCEPTED_BY_BOTH.map((url) => ({ label: `a throwaway database, which is not the server's own: ${new URL(url).hostname}`, url })),
  { label: "the server's maintenance database", url: at("postgres") },
  { label: "no database name", url: at("") },
  { label: "no port", url: GOOD.replace(/:\d+\//, "/") },
  { label: "a host that only starts with localhost", url: GOOD.replace("@localhost", "@localhost.example.com") },
  { label: "a harmless-looking query string", url: `${GOOD}?sslmode=disable` },
  { label: "only a space", url: " " },
  ...["PGHOSTADDR", "PGSERVICE", "PGDATABASE", "PGUSER"].map((name) => ({ label: `${name} in env`, url: GOOD, env: { [name]: "x" } })),
];
const table = REFUSED.map((r) => [r.label, r] as const);

let attempts = 0;
beforeEach(() => {
  attempts = 0;
  vi.spyOn(Socket.prototype, "connect").mockImplementation(function (this: Socket) {
    attempts++;
    queueMicrotask(() => this.destroy(new Error("a connection was tried")));
    return this;
  });
  vi.stubEnv(VARIABLE, undefined);
  settings.file = undefined;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  expect(attempts, "connections tried").toBe(0);
});

describe("testingAdminUrl", () => {
  it.each(table)(`refuses ${VARIABLE} when it is %s, and does not fall back to the file`, async (_label, { url, env = {} }) => {
    settings.file = GOOD;
    vi.stubEnv(VARIABLE, url);
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    expect(() => testingAdminUrl()).toThrow(/^refusing TEST_ADMIN_DATABASE_URL: /);
    await expect(createThrowawayDb("ci")).rejects.toThrow(/^refusing /);
    await expect(sweepOrphanDbs()).rejects.toThrow(/^refusing /);
  });

  it.each(table)("refuses the file's address when it is %s", async (_label, { url, env = {} }) => {
    settings.file = url;
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    expect(() => testingAdminUrl()).toThrow(/^refusing the address in \.env\.testing: /);
    await expect(createThrowawayDb("ci")).rejects.toThrow(/^refusing /);
  });

  it("takes the variable first and then needs no file; an empty variable counts as unset", () => {
    vi.stubEnv(VARIABLE, GOOD.replace("u:p", "other:p"));
    expect(new URL(testingAdminUrl()).username).toBe("other");
    settings.file = GOOD;
    vi.stubEnv(VARIABLE, "");
    expect(testingAdminUrl()).toBe(GOOD);
  });

  it("dials the variable's localhost as 127.0.0.1, like the file's", () => {
    vi.stubEnv(VARIABLE, GOOD);
    expect(new URL(testingAdminUrl()).hostname).toBe("127.0.0.1");
  });

  it("says what is missing when there is neither", () => {
    settings.file = "";
    expect(() => testingAdminUrl()).toThrow("DATABASE_URL missing from .env.testing");
  });

  it("never puts the address or its password in the reason", () => {
    for (const { url, env = {} } of REFUSED) {
      vi.unstubAllEnvs();
      vi.stubEnv(VARIABLE, url.replace("u:p", "u:hunter2pass"));
      for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
      expect(() => testingAdminUrl()).toThrow(expect.objectContaining({ message: expect.not.stringMatching(/hunter2pass|@localhost/) }));
    }
  });
});
