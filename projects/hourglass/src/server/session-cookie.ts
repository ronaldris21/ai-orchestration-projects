import "server-only";
// Takes the session cookie out of the browser. Not in a file of actions: everything exported there can be called by anyone.
import { cookies } from "next/headers";
import { sessionCookieName } from "./credential-stamp";

export async function clearSessionCookie(): Promise<void> {
  const name = await sessionCookieName();
  (await cookies()).delete({ name, path: "/", secure: name.startsWith("__Secure-") });
}
