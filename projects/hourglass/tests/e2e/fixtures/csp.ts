// CLK-97: every e2e and visual test fails on a CSP violation. The page reports each securitypolicyviolation event
// as a console line, and the test fails afterwards if any line is not allowed. Playwright injects init scripts over
// CDP, so the page's own CSP doesn't block this listener. Every context the test makes is watched: its own
// and any from `browser.newContext()` or `browser.newPage()`. Worker-scoped fixtures that make pages (the shared
// account's sign-up) are not.
import { type BrowserContext, expect, test as base } from "@playwright/test";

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

export const test = base.extend<{ allowCsp: RegExp[]; cspCollector: void }>({
  /** Violation lines a test expects: `test.use({ allowCsp: [/script-src-elem.*inline/] })`. */
  allowCsp: [[], { option: true }],

  // Auto, so it is set up before any context exists: the test's own context is made through browser.newContext too.
  cspCollector: [
    async ({ browser, allowCsp }, provide) => {
      const lines: string[] = [];
      const newContext = browser.newContext;
      browser.newContext = async (...args) => {
        const made = await newContext.apply(browser, args);
        await watch(made, lines);
        return made;
      };
      try {
        await provide();
      } finally {
        browser.newContext = newContext;
      }
      expect(
        lines.filter((line) => !allowCsp.some((re) => re.test(line))),
        "CSP violations",
      ).toEqual([]);
    },
    { auto: true },
  ],
});
