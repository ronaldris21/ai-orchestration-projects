import { z } from "zod";
import { line } from "@/lib/input";
import { EMAIL_MAX } from "@/lib/login-input";
import { readMailbox } from "@/server/email";
import { mailer } from "@/server/mailer";

export const dynamic = "force-dynamic";

const QUERY = z.object({ to: line(EMAIL_MAX).trim().min(1) });
const HEADERS = { "cache-control": "no-store" };

/** The messages that the local mailbox holds for one address (CLK-452). There is no such page where email is off or real. */
export function GET(request: Request) {
  if (mailer().transport !== "mailbox") return new Response("Not Found", { status: 404, headers: HEADERS });
  const query = QUERY.safeParse({ to: new URL(request.url).searchParams.get("to") });
  if (!query.success) return Response.json({ error: "Ask for one address: ?to=ana@example.test" }, { status: 400, headers: HEADERS });
  return Response.json({ messages: readMailbox(query.data.to) }, { headers: HEADERS });
}
