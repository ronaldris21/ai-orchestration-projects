import "server-only";

export type Email = { to: string; subject: string; text: string; html: string };
export type EmailContent = {
  subject: string;
  /** Plain text: escaped here, never HTML. */
  paragraphs: readonly string[];
  action?: { label: string; url: string };
  footer: string;
};

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ENTITIES[c] ?? c);
const oneLine = (s: string) => s.replace(/[\s\p{Cc}]+/gu, " ").trim();

/** The link as the URL parser writes it. The error does not repeat the link: it can open an account. */
function ownLink(url: string, origin: string): string {
  const own = URL.canParse(origin) ? new URL(origin).origin : "";
  const link = URL.canParse(url) ? new URL(url).href : "";
  // Compared as text, so a `blob:` link, which has the origin of the page that made it, and `user@host` don't pass.
  if (!/^https?:/.test(own) || !link.startsWith(`${own}/`)) throw new Error("The link of an email must be on the app's own origin.");
  return link;
}

/** Both parts of a message from plain text. Throws when the link is not on `origin` or the subject is not one line. */
export function renderEmail(c: EmailContent, o: { appName: string; origin: string }): Omit<Email, "to"> {
  if (/[\p{Cc}\u2028\u2029]/u.test(c.subject)) throw new Error("The subject of an email must be one line without control characters.");
  const action = c.action && { label: oneLine(c.action.label), url: ownLink(c.action.url, o.origin) };
  const paragraphs = c.paragraphs.map(oneLine);
  const footer = oneLine(c.footer);
  const appName = oneLine(o.appName);

  const text = [c.subject, ...paragraphs, ...(action ? [`${action.label}:\n${action.url}`] : []), footer, appName].join("\n\n") + "\n";

  const p = (s: string, style: string) => `<p style="${style}">${escapeHtml(s)}</p>`;
  const small = "margin:24px 0 0;font-size:13px;color:#52525b";
  const button = action
    ? `<p style="margin:24px 0"><a href="${escapeHtml(action.url)}" style="display:inline-block;padding:12px 20px;border-radius:6px;background:#18181b;color:#ffffff;text-decoration:none">${escapeHtml(action.label)}</a></p>
${p(action.url, "margin:0;font-size:13px;color:#52525b;word-break:break-all")}`
    : "";
  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(c.subject)}</title></head>
<body style="margin:0;padding:24px;background:#ffffff;color:#18181b;font-family:system-ui,sans-serif;font-size:16px;line-height:1.5">
<div style="max-width:560px;margin:0 auto">
<h1 style="margin:0 0 16px;font-size:20px">${escapeHtml(c.subject)}</h1>
${paragraphs.map((s) => p(s, "margin:0 0 16px")).join("\n")}
${button}
${p(footer, small)}
${p(appName, small)}
</div>
</body>
</html>
`;
  return { subject: c.subject, text, html };
}
