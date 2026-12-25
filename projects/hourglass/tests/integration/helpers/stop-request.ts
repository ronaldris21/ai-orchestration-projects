import { appBaseUrl } from "@/lib/app-origin";

/** A Stop as the app's own pages send it. `origin` null leaves the header out. */
export function stopRequest(body: unknown, origin: string | null | undefined = appBaseUrl(process.env)?.origin): Request {
  const headers = new Headers({ "content-type": "application/json", ...(origin ? { origin } : {}) });
  return new Request("http://localhost/tracker/stop", { method: "POST", headers, body: JSON.stringify(body) });
}
