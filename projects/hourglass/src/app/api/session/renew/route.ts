// POST /api/session/renew (CLK-480): the one place that renews a login. Pages only read the session, because they can't
// send a cookie while they render; this moves the end in the database and sends the cookie again in the same answer.
// <KeepSignedIn> calls it when a renewal is due (docs/security.md, "Renewing a login").
import { APIError } from "better-auth/api";
import { ownOrigin } from "@/lib/app-origin";
import { getAuth } from "@/server/auth";
import { getSession, getSessionRenewal, sessionRenewal } from "@/server/context";

const answer = (body: object, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const signedOut = () => answer({ error: "Signed out." }, 401);

/** better-auth's own renewal. Null when the session ended since it was read: the library only updates, never inserts. */
async function renew(headers: Headers) {
  try {
    return await getAuth().api.getSession({ headers, method: "POST", returnHeaders: true });
  } catch (err) {
    if (err instanceof APIError && err.statusCode === 401) return null;
    throw err;
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!ownOrigin(request.headers.get("origin"), process.env)) return answer({ error: "Wrong origin." }, 403);
  if (!(await getSession())) return signedOut();
  const current = await getSessionRenewal();
  if (!current) return signedOut();
  if (current.renewInMs > 0) return answer(current);

  const renewed = await renew(request.headers);
  if (!renewed?.response) return signedOut();
  const response = answer(await sessionRenewal(renewed.response.session.expiresAt));
  // Sent here and not left to nextCookies(), which drops a cookie it can't set without a word.
  for (const cookie of renewed.headers.getSetCookie()) response.headers.append("set-cookie", cookie);
  return response;
}
