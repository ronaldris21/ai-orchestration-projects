// A description of the running timer whose save failed (CLK-483): what the timer bar may still write, and what it says.
import { X } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { getTimerAction } from "@/app/(app)/tracker/actions";
import type { TimerActionResult } from "@/app/(app)/tracker/timer-types";
import { Button } from "@/components/ui/button";
import { stripBidiControls } from "@/lib/text";

/** How long a Stop waits for a read before it goes with the typed text. */
const READ_BEFORE_STOP_MS = 2_000;

/**
 * The field still holds the text. `no-answer`: a read comes before the next write. `workspace` and `invalid`: the server
 * refused it. `changed`: another description was written meanwhile, and nothing is written over it until the person,
 * told of it, goes on.
 */
type Held = { why: "no-answer" | "workspace" | "invalid" | "changed"; detail?: string };
/** The field doesn't hold the text any more, so the message does. `sure`: it is known not to be saved. */
type Dropped = { text: string; sure: boolean };
type Refused = Extract<TimerActionResult<unknown>, { ok: false }>;

/** As the server stores it. */
const stored = (text: string) => stripBidiControls(text).trim();
const heldFor = (r: Refused): Held => {
  if (r.code === "other_workspace") return { why: "workspace" };
  return r.code === "invalid" ? { why: "invalid", detail: r.error } : { why: "no-answer" };
};

export function useUnsavedDescription() {
  const [held, setHeld] = useState<Held | null>(null);
  const [dropped, setDropped] = useState<Dropped | null>(null);
  const now = useRef<Held | null>(null);
  /** What the server can have without anyone else having written it: what the edit began from, and what was sent since. */
  const ours = useRef<string[]>([]);

  const actions = useMemo(() => {
    const hold = (next: Held | null) => {
      now.current = next;
      setHeld(next);
    };
    const isOurs = (server: string) => ours.current.some((text) => stored(text) === stored(server));
    const saved = (text: string) => {
      ours.current = [text];
      hold(null);
    };
    const drop = (text: string, sure: boolean) => {
      if (stored(text)) setDropped({ text, sure });
      hold(null);
    };
    return {
      why: () => now.current?.why,
      saved,
      drop,
      /** An edit starts over `shown`. */
      began: (shown: string) => {
        if (!now.current) ours.current = [shown];
      },
      sending: (text: string) => void ours.current.push(text),
      failed: (r: Refused) => hold(heldFor(r)),
      /** Stop takes the text over. */
      release: () => hold(null),
      /** The person goes on: with a new text, or with this one after being told of the other description. */
      accept: () => {
        if (now.current?.why === "changed" || now.current?.why === "invalid") hold(null);
      },
      /** What a read of the same timer says. "send": write the typed text now. */
      heard: (server: string, typed: string): "saved" | "send" | null => {
        if (!now.current) return null;
        if (stored(server) === stored(typed)) {
          saved(server);
          return "saved";
        }
        if (now.current.why === "invalid") return null;
        if (!isOurs(server)) {
          ours.current = [server];
          hold({ why: "changed", detail: server });
        }
        return now.current.why === "changed" ? null : "send";
      },
      /** The text a Stop may carry after a save that got no answer: none over a description written elsewhere since. */
      forStop: async (id: string, typed: string): Promise<string | undefined> => {
        const read = getTimerAction().catch(() => null);
        const snap = await Promise.race([read, new Promise<null>((done) => setTimeout(done, READ_BEFORE_STOP_MS, null))]);
        const running = snap?.running;
        if (running?.id !== id || isOurs(running.description) || stored(running.description) === stored(typed)) return typed;
        drop(typed, true);
        return undefined;
      },
      dismiss: () => setDropped(null),
    };
  }, []);

  return [actions, { held, dropped }] as const;
}

function heldText(held: Held): string {
  if (held.why === "no-answer") return "Your description isn't saved yet: no answer from the server. It stays in the field and is saved once the server answers.";
  if (held.why === "workspace") return "Your description isn't saved. It stays in the field, so you can copy it.";
  if (held.why === "invalid") return `Your description isn't saved: ${held.detail}`;
  const other = held.detail ? `changed elsewhere to “${held.detail}”` : "cleared elsewhere";
  return `The description was ${other}, so yours isn't saved. Edit yours, or press Enter in the field, to save it.`;
}

const BOX = "mt-2 max-h-32 overflow-y-auto rounded-lg border border-destructive bg-card px-3 py-2 text-sm wrap-anywhere";

type NoteProps = { held: Held | null; dropped: Dropped | null; onDismiss: () => void };

/** Always in the page, so that a screen reader hears what is put in it. */
export function UnsavedDescriptionNote({ held, dropped, onDismiss }: NoteProps) {
  return (
    <div aria-live="polite">
      {held && (
        <p data-testid="timer-description-unsaved" className={BOX}>
          {heldText(held)}
        </p>
      )}
      {dropped && (
        <div data-testid="timer-description-dropped" className={`${BOX} flex items-start gap-3`}>
          <p className="min-w-0 flex-1">
            {dropped.sure ? "This description wasn't saved:" : "This description may not have been saved:"} <q className="select-all">{dropped.text}</q>
          </p>
          <Button variant="ghost" size="icon-sm" className="-my-1 -mr-2 shrink-0" aria-label="Dismiss" onClick={onDismiss}>
            <X />
          </Button>
        </div>
      )}
    </div>
  );
}
