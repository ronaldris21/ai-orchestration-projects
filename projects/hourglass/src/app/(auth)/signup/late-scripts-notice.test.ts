import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LateScriptsNotice } from "./late-scripts-notice";

describe("LateScriptsNotice", () => {
  it("is in the server's HTML, hidden until late, and says what to do", () => {
    const html = renderToStaticMarkup(createElement(LateScriptsNotice));
    expect(html).toContain("This page has not finished loading. If nothing happens when you press Create account, reload the page.");
    expect(html).toContain('role="alert"');
    expect(html).toContain("reveal-late");
  });
});
