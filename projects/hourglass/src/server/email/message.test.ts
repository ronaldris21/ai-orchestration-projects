import { describe, expect, it } from "vitest";
import { type EmailContent, renderEmail } from "./message";

const origin = "https://app.example.com";
const link = `${origin}/reset?token=abc&next=%2Fhome`;
const content: EmailContent = {
  subject: "Choose a new secret word",
  paragraphs: ["Someone asked for this.", "The link works for one hour."],
  action: { label: "Continue", url: link },
  footer: "You can ignore this message.",
};
const render = (over: Partial<EmailContent> = {}, o = { appName: "Acme", origin }) => renderEmail({ ...content, ...over }, o);
const unescape = (html: string) => html.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&#39;", "'").replaceAll("&amp;", "&");

describe("renderEmail", () => {
  it("puts the same paragraphs, link, footer and app name in both parts", () => {
    const { subject, text, html } = render();
    expect(subject).toBe(content.subject);
    for (const part of [text, unescape(html)]) {
      for (const expected of [...content.paragraphs, "Continue", link, content.footer, "Acme"]) expect(part).toContain(expected);
    }
    expect(html).toContain(`href="${link.replaceAll("&", "&amp;")}"`);
  });

  it("writes a message without an action", () => {
    const { text, html } = render({ action: undefined });
    expect(html).not.toContain("href=");
    expect(text).not.toContain("http");
  });

  it("escapes every field it is given", () => {
    const evil = `<script>alert("1")</script> & 'x'`;
    const safe = "&lt;script&gt;alert(&quot;1&quot;)&lt;/script&gt; &amp; &#39;x&#39;";
    const fields = { subject: evil, paragraphs: [evil], footer: evil, action: { label: evil, url: link } };
    const { text, html } = render(fields, { appName: evil, origin });
    expect(html).not.toMatch(/<script|alert\("/);
    // Title, heading, app name, paragraph, label and footer.
    expect(html.split(safe)).toHaveLength(7);
    expect(text).toContain(evil);
  });

  it("keeps a quote in the link inside its attribute", () => {
    const { html } = render({ action: { label: "Go", url: `${origin}/a?q="onclick='x'` } });
    expect(html).not.toMatch(/"onclick|'x'/);
  });

  it("keeps a paragraph on one line, so text from a person can't look like a new paragraph", () => {
    const { text, html } = render({ paragraphs: ["Team A\r\n\r\nPay\u2028now\u0000here"] });
    expect(text).toContain("Team A Pay now here");
    expect(html).toContain("Team A Pay now here");
  });

  it.each(["a\r\nBcc: x@example.com", "a\nb", "a\u0000b", "a\u0085b", "a\u2028b"])("refuses the subject %j", (subject) => {
    expect(() => render({ subject })).toThrow(/subject/);
  });

  it.each([
    "https://evil.example.net/reset",
    "https://app.example.com.evil.example.net/",
    "https://app.example.com@evil.example.net/",
    "https://someone@app.example.com/",
    "http://app.example.com/reset",
    "https://app.example.com:8443/reset",
    "//evil.example.net/reset",
    "/reset",
    "javascript:alert(1)",
    "blob:https://app.example.com/1",
    "",
  ])("refuses the link %j, which is not on the app's origin, without repeating it", (url) => {
    const go = () => render({ action: { label: "Go", url } });
    expect(go).toThrow("The link of an email must be on the app's own origin.");
  });

  it("refuses every link when the origin itself is not a web address", () => {
    expect(() => render({ action: { label: "Go", url: "data:text/html,x" } }, { appName: "Acme", origin: "data:," })).toThrow(/origin/);
  });
});
