"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, type ConfirmRequest } from "@/components/ui/confirm-dialog";
import { FieldError, Label, NativeSelect } from "@/components/ui/input";
import { attempt } from "@/lib/action-failure";
import type { CurrencyResult } from "@/server/rates";
import { setCurrencyAction } from "./actions";

type Props = { workspaceId: string; currency: string; options: { code: string; label: string }[] };
/** `draft`: a pick not saved yet. `saved`: the currency just changed to. */
type State = { draft?: string; saved?: string; error?: string };
/** The server's answer, or why it gave none. */
type Answer = CurrencyResult | { ok: false; code?: undefined; error: string };

const CHANGE = { tried: "change the currency", done: "the currency was changed" };

export function CurrencyForm({ workspaceId, currency, options }: Props) {
  const [{ draft, saved, error }, show] = useState<State>({});
  const [asking, setAsking] = useState<ConfirmRequest | null>(null);
  const [pending, startTransition] = useTransition();
  const selected = draft ?? currency;

  async function change(to: string, confirmed: boolean): Promise<Answer> {
    const answer = await attempt<Answer>(() => setCurrencyAction({ workspaceId, from: currency, to, confirmed }), CHANGE, (error) => ({ ok: false, error }));
    if (answer.ok) show({ saved: to === currency ? undefined : to });
    return answer;
  }

  function ask(to: string, description: string) {
    setAsking({
      title: `Change the currency to ${to}?`,
      description,
      confirmLabel: `Change to ${to}`,
      tone: "default",
      run: async () => {
        const answer = await change(to, true);
        return answer.ok ? null : answer.error;
      },
    });
  }

  function submit(form: FormData) {
    // From what was sent: a press before the scripts load holds a pick that the state never saw.
    const to = String(form.get("currency"));
    startTransition(async () => {
      const answer = await change(to, false);
      if (answer.ok) return;
      if (answer.code !== "confirm") return show({ draft: to, error: answer.error });
      show({ draft: to });
      ask(to, answer.error);
    });
  }

  return (
    <div className="@container rounded-lg border bg-card p-5 shadow-xs">
      {/* A client function, so that React keeps an early press and sends it once loaded. Not reset: the pick stays. */}
      <form action={submit} onReset={(e) => e.preventDefault()} aria-busy={pending || undefined} className="flex flex-col gap-1.5">
        <Label htmlFor="currency">Currency</Label>
        <div className="flex flex-wrap items-center gap-2">
          <NativeSelect id="currency" name="currency" value={selected} onChange={(e) => show({ draft: e.target.value })} aria-invalid={error ? true : undefined} aria-describedby={error ? "currency-error currency-help" : "currency-help"} className="min-w-0 flex-1 basis-56 @[560px]:max-w-72">
            {options.map(({ code, label }) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </NativeSelect>
          <Button type="submit" variant="outline" pending={pending}>
            Update currency
          </Button>
          <p role="status" className="text-sm text-success">{saved && `Currency updated to ${saved}.`}</p>
        </div>
        <FieldError id="currency-error" message={error} />
        <p id="currency-help" className="text-xs text-muted-foreground">
          Rates are kept in the currency they were typed in. Nothing is converted.
        </p>
      </form>
      {/* Also called after a confirmed change, so it keeps what that change just showed. */}
      <ConfirmDialog request={asking} onClose={() => { setAsking(null); show((now) => ({ ...now, draft: undefined })); }} />
    </div>
  );
}
