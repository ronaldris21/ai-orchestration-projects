// CLK-97: every e2e and visual test fails on a CSP violation. The page reports each securitypolicyviolation event
// as a console line, and the test fails afterwards if any line is not allowed. Playwright injects init scripts over
// CDP, so the page's own CSP doesn't block this listener. Contexts a test creates itself with `browser.newContext()`
// are not covered.
import { expect, test as base } from "@playwright/test";

export { expect } from "@playwright/test";

const VIOLATION_PREFIX = "[csp-violation] ";

export const test = base.extend<{ allowCsp: RegExp[] }>({
  /** Violation lines a test expects: `test.use({ allowCsp: [/script-src-elem.*inline/] })`. */
  allowCsp: [[], { option: true }],

  context: async ({ context, allowCsp }, provide) => {
    await context.addInitScript((prefix) => {
      window.addEventListener("securitypolicyviolation", (e) => {
        const detail = { directive: e.effectiveDirective, blocked: e.blockedURI, disposition: e.disposition, path: location.pathname };
        console.error(prefix + JSON.stringify(detail));
      });
    }, VIOLATION_PREFIX);
    const lines: string[] = [];
    context.on("console", (msg) => {
      if (msg.text().startsWith(VIOLATION_PREFIX)) lines.push(msg.text().slice(VIOLATION_PREFIX.length));
    });
    await provide(context);
    expect(
      lines.filter((line) => !allowCsp.some((re) => re.test(line))),
      "CSP violations",
    ).toEqual([]);
  },
});
