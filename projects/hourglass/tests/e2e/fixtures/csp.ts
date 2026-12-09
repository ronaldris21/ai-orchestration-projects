// CLK-97: every e2e and visual test fails on a CSP violation. The page reports each securitypolicyviolation event
// as a console line, and the test fails afterwards if any line is not allowed. Playwright injects init scripts over
// CDP, so the page's own CSP doesn't block this listener. Every context the test makes is watched: its own
// and any from `browser.newContext()` or `browser.newPage()`. The shared account's sign-up (a worker fixture) collects
// on its own through withCspCollector.
import { type Browser, type BrowserContext, expect, test as base } from "@playwright/test";

export { expect } from "@playwright/test";

const VIOLATION_PREFIX = "[csp-violation] ";

async function watch(context: BrowserContext, lines: string[]) {
  await context.addInitScript((prefix) => {
    window.addEventListener("securitypolicyviolation", (e) => {
      const detail = { directive: e.effectiveDirective, blocked: e.blockedURI, disposition: e.disposition, path: location.pathname };
      console.error(prefix + JSON.stringify(detail));
    });
  }, VIOLATION_PREFIX);
  context.on("console", (msg) => {
    if (msg.text().startsWith(VIOLATION_PREFIX)) lines.push(msg.text().slice(VIOLATION_PREFIX.length));
  });
}

/**
 * Runs `body` with every context made through `browser.newContext()` (and so `newPage()`) watched, then fails if a
 * violation not matched by `allow` was reported. The original method is taken from Browser's prototype, so a nested
 * call collects on its own and the outer one doesn't see its contexts.
 */
export async function withCspCollector<T>(browser: Browser, allow: RegExp[], body: () => Promise<T>): Promise<T> {
  const lines: string[] = [];
  const previous = browser.newContext;
  const original = Object.getPrototypeOf(browser).newContext as Browser["newContext"];
  browser.newContext = async (...args) => {
    const made = await original.apply(browser, args);
    await watch(made, lines);
    return made;
  };
  let result: T;
  try {
    result = await body();
  } finally {
    browser.newContext = previous;
  }
  expect(
    lines.filter((line) => !allow.some((re) => re.test(line))),
    "CSP violations",
  ).toEqual([]);
  return result;
}

export const test = base.extend<{ allowCsp: RegExp[]; cspCollector: void }>({
  /** Violation lines a test expects: `test.use({ allowCsp: [/script-src-elem.*inline/] })`. */
  allowCsp: [[], { option: true }],

  // Auto, so it is set up before any context exists: the test's own context is made through browser.newContext too.
  cspCollector: [
    async ({ browser, allowCsp }, provide) => {
      await withCspCollector(browser, allowCsp, () => provide());
    },
    { auto: true },
  ],
});
