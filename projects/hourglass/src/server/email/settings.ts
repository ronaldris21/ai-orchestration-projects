import "server-only";

export type EmailSettings =
  | { transport: "off" }
  | { transport: "mailbox" }
  | { transport: "http"; url: string; key: string; from: string };

type Env = Readonly<Record<string, string | undefined>>;
type HttpSetting = "EMAIL_HTTP_URL" | "EMAIL_HTTP_KEY" | "EMAIL_FROM";

function isHttpsUrl(value: string): boolean {
  const url = URL.canParse(value) ? new URL(value) : null;
  return url !== null && url.href.startsWith(`https://${url.host}/`);
}

/** Control characters and the ones nobody sees, such as a mark that turns the text around. */
const HIDDEN = String.raw`\p{Cc}\p{Cf}\p{Zl}\p{Zp}`;
const PART = String.raw`[^${HIDDEN}\s()<>\[\]:;@\\,"]+`;
const ADDRESS = `${PART}@${PART}`;
// Plain words, or anything between double quotes: unquoted, mail reads ( ) < > [ ] : ; @ \ , . " as something else.
const NAME = String.raw`(?:[^${HIDDEN}()<>\[\]:;@\\,."]*|"(?:[^${HIDDEN}"\\]|\\[^${HIDDEN}])*" *)`;
/** An address alone, or a name and an `<address>`: anything else ends every message in the provider's final refusal. */
const SENDER = new RegExp(String.raw`^(?:${ADDRESS}|${NAME}<${ADDRESS}>)$`, "u");

const RULES: Record<HttpSetting, { valid: (value: string) => boolean; must: string }> = {
  EMAIL_HTTP_URL: { valid: isHttpsUrl, must: "be an https:// address without a user name" },
  EMAIL_HTTP_KEY: { valid: (v) => /^[\x21-\x7e]+$/.test(v), must: "be one word of plain characters" },
  EMAIL_FROM: {
    valid: (v) => SENDER.test(v),
    must: 'be an address, or a name and an <address>, with the name in double quotes when it holds one of ( ) < > [ ] : ; @ \\ , . ", and no invisible character',
  },
};

function httpSettings(env: Env): EmailSettings {
  const value = (name: HttpSetting) => env[name]?.trim() ?? "";
  const names = Object.keys(RULES) as HttpSetting[];
  const missing = names.filter((name) => value(name) === "");
  if (missing.length > 0) throw new Error(`EMAIL_TRANSPORT is http, but these settings are missing: ${missing.join(", ")}.`);
  const wrong = names.filter((name) => !RULES[name].valid(value(name)));
  if (wrong.length > 0) throw new Error(wrong.map((name) => `${name} must ${RULES[name].must}.`).join(" "));
  return { transport: "http", url: value("EMAIL_HTTP_URL"), key: value("EMAIL_HTTP_KEY"), from: value("EMAIL_FROM") };
}

/**
 * Throws an Error that names settings, never values. Empty counts as unset.
 * `mailboxAllowed` is the caller's decision, from an allow-list of environments. The deploy rehearsal runs on a copy
 * of real data, so it gets no transport whatever the caller says.
 */
export function readEmailSettings(env: Env, o: { mailboxAllowed: boolean }): EmailSettings {
  const transport = env.EMAIL_TRANSPORT?.trim() ?? "";
  if (transport === "") return { transport: "off" };
  if (transport !== "mailbox" && transport !== "http") throw new Error("EMAIL_TRANSPORT must be mailbox or http, or unset to turn email off.");
  if (env.APP_ENV?.trim() === "rehearsal") throw new Error("EMAIL_TRANSPORT must be unset in the deploy rehearsal.");
  if (transport === "http") return httpSettings(env);
  if (!o.mailboxAllowed) throw new Error("EMAIL_TRANSPORT=mailbox is not allowed in this environment: anyone could read the messages.");
  return { transport: "mailbox" };
}
