// POST /tracker/stop (CLK-354): stops the caller's running timer. A route and not a server action, because Next sends a
// tab's actions one at a time, so a Stop would wait behind any of them that gets no answer, itself included. Next checks
// the origin only for actions, so this checks its own, before it reads anything (docs/security.md, "Stop").
import { z } from "zod";
import { reportAnsweredError } from "@/instrumentation-node";
import { ownOrigin } from "@/lib/app-origin";
import { refusedDigest } from "@/lib/shown-workspace";
import { getContext } from "@/server/context";
import { stopTimer } from "@/server/time-entries";
import { sincePress } from "@/server/time-entry-input";
import { failure } from "../timer-types";

const stopBody = z.strictObject({
  id: z.guid(),
  agoMs: sincePress,
  /** When this request was sent, on the server's clock in ms. Null while the browser doesn't know that clock. */
  sentAt: z.int().min(0).max(8.64e15).nullable(),
  /** Text the timer bar had not saved yet. The real limit is runningTimerPatch's. */
  description: z.string().max(10_000).optional(),
});

const answer = (body: object, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

export async function POST(request: Request): Promise<Response> {
  if (!ownOrigin(request.headers.get("origin"), process.env)) return answer({ ok: false, code: "forbidden", error: "Wrong origin." }, 403);
  try {
    await getContext();
  } catch (err) {
    const digest = refusedDigest(err);
    if (!digest) throw err;
    await reportAnsweredError(err, request, "/(app)/tracker/stop");
    return answer({ ok: false, digest }, 409);
  }
  const body = stopBody.safeParse(await request.json().catch(() => null));
  if (!body.success) return answer({ ok: false, code: "invalid", error: "Reload the page and try again." }, 400);
  const r = await stopTimer(body.data);
  if (r.ok) return answer({ ok: true, value: { durationSeconds: r.value.entry.durationSeconds, discarded: r.value.discarded } });
  return answer(r.code === "late" ? { ...r, serverNow: new Date().toISOString() } : failure(r));
}
