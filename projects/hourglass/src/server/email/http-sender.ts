import "server-only";
import { z } from "zod";
import type { Sender } from "./sender";
import type { EmailSettings } from "./settings";

/** The provider says the message itself is wrong, so sending it again cannot help. Anything else can be put right. */
const FINAL = new Set([400, 413, 422]);
const ACCEPTED = z.object({ id: z.string().max(200).regex(/^[\x21-\x7e]+$/) });
/** A success answer is one short id: a longer one is not the provider's, and nobody should hold it in memory. */
const MAX_ANSWER_BYTES = 64 * 1024;

function acceptedId(answer: string): string | null {
  try {
    return ACCEPTED.parse(JSON.parse(answer)).id;
  } catch {
    return null;
  }
}

/** The body as text, or null when it passes the limit. The rest is then cancelled, which closes the connection. */
async function shortAnswer(response: Response): Promise<string | null> {
  const reader = response.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_ANSWER_BYTES) {
      void reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * One POST in the shape of Resend's "send email" call (https://resend.com/docs/api-reference/emails/send-email).
 * A refusal is known by its status alone: the provider's words can repeat the address or the link, so nobody reads them.
 */
export function httpSender(s: Extract<EmailSettings, { transport: "http" }>, fetchFn: typeof fetch = fetch): Sender {
  return async (e, { id, signal }) => {
    const failed = (code: string, retry = true) => ({ ok: false, retry, code }) as const;
    const lost = () => failed(signal.aborted ? "timeout" : "network");
    let response: Response;
    try {
      response = await fetchFn(s.url, {
        method: "POST",
        headers: { authorization: `Bearer ${s.key}`, "content-type": "application/json", "idempotency-key": id },
        body: JSON.stringify({ from: s.from, to: [e.to], subject: e.subject, text: e.text, html: e.html }),
        // A redirect would take the key and the message to an address nobody configured.
        redirect: "error",
        signal,
      });
    } catch {
      return lost();
    }
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      return failed(`http-${response.status}`, !FINAL.has(response.status));
    }
    let answer: string | null;
    try {
      answer = await shortAnswer(response);
    } catch {
      return lost();
    }
    // A 2xx without an id may be a page that is not the provider's. The same key keeps a second try from sending twice.
    const providerId = answer === null ? null : acceptedId(answer);
    return providerId === null ? failed("bad-answer") : { ok: true, providerId };
  };
}
