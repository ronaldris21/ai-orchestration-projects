import { findMyTimerAction } from "@/app/(app)/tracker/actions";
import { MAYBE_AN_EXTENSION } from "@/lib/action-failure";
import { workspaceFailure } from "@/lib/shown-workspace";
import { STOPPED_ELSEWHERE } from "./call-action";
import { sendStop, type StopAnswer } from "./send-stop";

/** How long the question where a timer runs may take. It is an action, so it waits behind any other that gets no answer. */
const WHERE_LIMIT_MS = 5_000;

/** Where the timer `id` runs, or null when it has ended. Rejects when the server doesn't say. */
export async function whereItRuns(id: string) {
  const found = await Promise.race([findMyTimerAction(), new Promise<undefined>((done) => setTimeout(done, WHERE_LIMIT_MS))]);
  if (found === undefined) throw new Error("No answer.");
  return found?.id === id ? found : null;
}

type Place = NonNullable<Awaited<ReturnType<typeof whereItRuns>>>;

/** `unnamed`: the server got the Stop without the workspace of the page. */
function stillRuns({ workspaceName: name, here }: Place, unnamed: boolean): string {
  if (name === null) return "Your timer is still running in a workspace you are no longer in. Starting another timer ends it.";
  const next = !here ? `Switch to ${name} to stop it.` : unnamed ? "Reload the page and stop it there." : "Press Stop again.";
  return `Your timer is still running in ${name}. ${next}`;
}

/** `unnamed`: this page is from before the workspace header, so only a reload helps. */
const unconfirmed = (unnamed: boolean) =>
  `Couldn't confirm that your timer stopped. ${unnamed ? "Reload the page and stop it there." : "Switch to the workspace where you started it to check."}`;

/**
 * `stopAgain`: the timer runs here and only another Stop is needed, so it helps only where there is one to press.
 * `stale`: the session has left the page's workspace, so re-reading the page would be refused and replace all of it.
 */
type Checked = StopAnswer & { stopAgain?: true; stale?: true };

/**
 * One Stop, and the truth about a timer it did not reach. "Nothing is running" can mean that the timer runs in another
 * workspace, so that and a refusal over the workspace ask the server where it is: `not_found` then says that it has
 * ended, `other_workspace` that it runs on, or may, with what to do about it.
 */
export async function stopAndCheck(...stop: Parameters<typeof sendStop>): Promise<Checked> {
  let unnamed = false;
  let stale = false;
  try {
    const answer = await sendStop(...stop);
    if (answer.ok || answer.code !== "not_found") return answer;
  } catch (refused) {
    const failure = workspaceFailure(refused, null);
    unnamed = failure === "no-workspace";
    stale = failure !== null && !unnamed;
  }
  const running = (text: string): Checked => ({ ok: false, code: "other_workspace", error: unnamed ? `${text} ${MAYBE_AN_EXTENSION}` : text });
  try {
    const place = await whereItRuns(stop[0].id);
    if (!place) return { ok: false, code: "not_found", error: STOPPED_ELSEWHERE, ...(stale && { stale }) };
    const answer = running(stillRuns(place, unnamed));
    return place.here && !unnamed ? { ...answer, stopAgain: true } : answer;
  } catch {
    return running(unconfirmed(unnamed));
  }
}
