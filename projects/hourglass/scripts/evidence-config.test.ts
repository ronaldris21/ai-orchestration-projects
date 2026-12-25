// The recording config behind `pnpm evidence <ID>`: the browser reaches only the app under test, and one tag picks the test.
import { afterEach, describe, expect, it, vi } from "vitest";

describe("playwright.evidence.config.ts", () => {
  afterEach(() => vi.unstubAllEnvs());

  async function load(id: string) {
    vi.resetModules();
    vi.stubEnv("E2E_BASE_URL", "http://127.0.0.1:3333");
    vi.stubEnv("EVIDENCE_DIR", "/evidence");
    vi.stubEnv("EVIDENCE_ID", id);
    return (await import("../playwright.evidence.config")).default;
  }

  it("lets the browser reach the app and nothing else, keeps the target guard and records no trace", async () => {
    const config = await load("CLK-12");
    // Chromium flags, not `use.proxy`: that one also sends page.request through port 9, and its bypass ignores the port.
    expect(config.projects?.[0]?.use?.launchOptions?.args).toEqual(["--proxy-server=http://127.0.0.1:9", "--proxy-bypass-list=<-loopback>;127.0.0.1:3333"]);
    expect(config.use?.proxy).toBeUndefined();
    expect(config.globalSetup).toBe("./tests/e2e/fixtures/e2e-target-setup.ts");
    expect(config.use?.trace).toBe("off");
    expect(config.projects?.map((p) => [p.name, p.use?.proxy, p.use?.trace])).toEqual([["desktop", undefined, undefined]]);
  });

  it("records the test of exactly that ticket", async () => {
    const grep = (await load("CLK-12")).grep as RegExp;
    expect(grep.test("adds an entry @evidence:CLK-12")).toBe(true);
    for (const other of ["CLK-123", "CLK-12b"]) expect(grep.test(`adds an entry @evidence:${other}`)).toBe(false);
  });

  it.each(["", "CLK", "CLK-12|."])("refuses %j as a ticket ID", async (id) => {
    await expect(load(id)).rejects.toThrow(/ticket ID/);
  });
});
