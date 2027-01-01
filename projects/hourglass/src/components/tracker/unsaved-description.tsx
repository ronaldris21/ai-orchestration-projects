// A description of the running timer that isn't saved (CLK-483): what the timer bar may write over, and what it says.
// The server checks that with the write itself (`over`, updateRunningTimer), so no read has to come first.
import { X } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import type { TimerActionResult } from "@/app/(app)/tracker/timer-types";
import { Button } from "@/components/ui/button";
import { MAX_DESCRIPTION_LENGTH, stripBidiControls } from "@/lib/text";

/** How many of the newest texts sent a save still names, besides the one the edit began from. */
const NAMED_SENT = 19;

/**
 * The field still holds the text, and a save of it failed. `no-answer`: none came. `workspace` and `invalid`: the server
 * refused it. `changed`: the timer has another description, `detail`, which stays until the person, told of it, goes on.
 */
type Held = { why: "no-answer" | "workspace" | "invalid" | "changed"; detail?: string };
/** The field doesn't hold the text any more, so the message does. `sure`: it is known not to be saved. */
type Dropped = { text: string; sure: boolean; reason?: string };
type Answer = TimerActionResult<unknown>;
type Refused = Extract<Answer, { ok: false }>;
/** A text that went ahead of a Stop: what was wrong with it before, and the answer of the save, if one was tried. */
type Ahead = { text: string; was: Held; answer?: Promise<Answer> };
type Unwritten = Dropped & { held: Held };

/** As the server stores it. */
const stored = (text: string) => stripBidiControls(text).trim();
const heldFor = (r: Refused): Held => {
  if (r.code === "other_workspace") return { why: "workspace" };
  if (r.code === "invalid") return { why: "invalid", detail: r.error };
  return r.description === undefined ? { why: "no-answer" } : { why: "changed", detail: r.description };
};
const reasonFor = (held: Held) => (held.why === "changed" ? "It was changed elsewhere." : held.why === "invalid" ? held.detail : undefined);

/** What became of a text that went ahead of a Stop, or null when it was written. */
export async function unwritten({ text, was, answer }: Ahead): Promise<Unwritten | null> {
  // The Stop waited for the save, so one that has its answer gives it at once.
  const r = await Promise.race([answer, new Promise<undefined>((done) => setTimeout(done))]);
  if (r?.ok) return null;
  const held = r ? heldFor(r) : was;
  return { text, held, sure: held.why !== "no-answer", reason: reasonFor(held) };
}

export function useUnsavedDescription() {
  const [said, setSaid] = useState<Held | null>(null);
  const [dropped, setDropped] = useState<Dropped | null>(null);
  /** As `said`, but null once the person has gone on, while the message stays until a save says more. */
  const now = useRef<Held | null>(null);
  /** What a save may write over: what the edit began from, then what was sent since, which the server may have. */
  const ours = useRef<string[]>([]);

  const actions = useMemo(() => {
    const hold = (next: Held | null) => {
      now.current = next;
      setSaid(next);
    };
    const saved = (text: string) => {
      const at = ours.current.map(stored).lastIndexOf(stored(text));
      ours.current = at < 0 ? [text] : ours.current.slice(at);
      hold(null);
    };
    const drop = ({ text, sure, reason }: Dropped) => {
      if (stored(text)) setDropped({ text, sure, reason });
      hold(null);
    };
    /** `text` is sent: the result is what it may write over. */
    const sending = (text: string): string[] => {
      const over = ours.current;
      ours.current = [over[0] ?? text, ...[...over.slice(1), text].slice(-NAMED_SENT)];
      // The server takes no longer one, and can't have stored one.
      return over.filter((sent) => sent.length <= 4 * MAX_DESCRIPTION_LENGTH);
    };
    return {
      why: () => now.current?.why,
      saved,
      drop,
      sending,
      /** An edit starts over `shown`. */
      began: (shown: string) => {
        if (!now.current) ours.current = [shown];
      },
      failed: (r: Refused) => hold(heldFor(r)),
      restore: hold,
      /** The person goes on: with a new text, or with this one, after being told. */
      accept: () => {
        const held = now.current;
        if (held?.why === "changed") ours.current = [held.detail ?? ""];
        if (held?.why === "changed" || held?.why === "invalid") now.current = null;
      },
      /** What a read of the same timer says. "send": write the typed text now. */
      heard: (server: string, typed: string): "saved" | "send" | null => {
        const held = now.current;
        // Nothing has failed: text the person typed is still saved over a newer one they were not asked about (CLK-398).
        if (!held) {
          ours.current = [server];
          return null;
        }
        if (stored(server) === stored(typed)) {
          saved(server);
          return "saved";
        }
        if (held.why === "changed" && server !== held.detail) hold({ why: "changed", detail: server });
        return held.why === "no-answer" || held.why === "workspace" ? "send" : null;
      },
      /**
       * A Stop takes the typed text over. It writes what it carries without a check, so a text whose save failed goes
       * ahead of it as a save, which checks: `carried` is the text the Stop itself may write.
       */
      takeForStop: (typed: string | undefined, save: (text: string, over: string[]) => Promise<Answer>): { carried?: string; ahead?: Ahead } => {
        const was = now.current;
        hold(null);
        if (!was || typed === undefined) return { carried: typed };
        const answer = was.why === "no-answer" || was.why === "workspace" ? save(typed, sending(typed)) : undefined;
        return { ahead: { text: typed, was, answer } };
      },
      dismiss: () => setDropped(null),
    };
  }, []);

  return [actions, { held: said, dropped }] as const;
}

function heldText(held: Held): string {
  if (held.why === "no-answer") return "Your description isn't saved yet: no answer from the server. It stays in the field and is saved once the server answers.";
  if (held.why === "workspace") return "Your description isn't saved. It stays in the field, so you can copy it.";
  if (held.why === "invalid") return `Your description isn't saved: ${held.detail}`;
  // What to do comes first: a long description would push it out of the box.
  const other = held.detail ? `changed elsewhere to “${held.detail}”` : "cleared elsewhere";
  return `Yours isn't saved: edit it, or press Enter in the field, to save it. The description was ${other}.`;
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
            {dropped.reason && `${dropped.reason} `}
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
