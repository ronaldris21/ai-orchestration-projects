// Where the payment provider tells us that something changed (CLK-457). It has no session and sends no Origin: the
// signature is the check. Here an event is only checked and stored, because the provider waits for the answer.
import { after } from "next/server";
import { failureCode, handleDue, receiveWebhook } from "@/server/billing";
import { readBoundedBytes } from "@/server/csp-report";
import { billing } from "@/server/plan";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 256 * 1024;
const answer = (status: number) => new Response(null, { status, headers: { "cache-control": "no-store" } });

/** The bytes as they came, because those are signed. null: too many, or the sender went away. */
async function bodyOf(request: Request): Promise<Uint8Array | null> {
  if (Number(request.headers.get("content-length")) > MAX_BYTES) return null;
  return readBoundedBytes(request.body, MAX_BYTES).catch(() => null);
}

export async function POST(request: Request, { params }: { params: Promise<{ provider: string }> }) {
  const d = billing();
  if (!d || (await params).provider !== d.provider.id) return answer(404);
  const body = await bodyOf(request);
  if (!body) return answer(413);
  const failed = (step: string) => (err: unknown) => d.log({ evt: "billing_failed", provider: d.provider.id, step, code: failureCode(err) });
  try {
    const received = await receiveWebhook(d, body, request.headers);
    if (received === "unsigned") return answer(400);
    if (received === "stored") after(() => handleDue(d, { max: 5 }).then(() => {}, failed("after")));
    return answer(200);
  } catch (err) {
    failed("receive")(err);
    return answer(500); // the provider sends it again
  }
}
